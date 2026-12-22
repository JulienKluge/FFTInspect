import { RFFT } from './fft.js';

const COS_TERMS = {
  rect: [1],
  hann: [0.5, 0.5],
  bh: [0.35875, 0.48829, 0.14128, 0.01168],
  flattop: [0.21557895, 0.41663158, 0.277263158, 0.083578947, 0.006947368],
};

export function makeWindow(type, n) {
  const c = COS_TERMS[type], w = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < c.length; j++) w[i] += (j & 1 ? -1 : 1) * c[j] * Math.cos((2 * Math.PI * j * i) / n);
  }
  return w;
}

export const db = (p) => 10 * Math.log10(p + 1e-30);

// Windowed, optionally zero-padded spectrum of real samples.
// compute() writes A^2, the squared peak amplitude a sine at that bin would have.
export class Analyzer {
  constructor(len, nfft, win) {
    this.len = len; this.nfft = nfft; this.bins = nfft / 2 + 1;
    this.w = makeWindow(win, len);
    this.s1 = 0; this.s2 = 0;
    for (const v of this.w) { this.s1 += v; this.s2 += v * v; }
    this.x = new Float64Array(nfft);
    this.rfft = new RFFT(nfft);
  }

  compute(src, start, out, removeMean) {
    const { len, x, w, rfft, bins } = this;
    let m = 0;
    if (removeMean) { for (let i = 0; i < len; i++) m += src[start + i]; m /= len; }
    for (let i = 0; i < len; i++) x[i] = (src[start + i] - m) * w[i];
    rfft.forward(x);
    const k = 4 / (this.s1 * this.s1), { re, im } = rfft;
    for (let i = 0; i < bins; i++) out[i] = k * (re[i] * re[i] + im[i] * im[i]);
    out[0] /= 4; out[bins - 1] /= 4;
  }

  // Multiply A^2 by this to get the one-sided PSD in unit^2/Hz (mean-square density).
  psdFactor(fs) { return (this.s1 * this.s1) / (2 * fs * this.s2); }
}

// Mean-square value in [f0, f1]: integral of the PSD, with partial bins at the edges.
export function bandPower(p, df, psdFactor, f0, f1) {
  let sum = 0;
  const last = p.length - 1;
  const a = Math.max(0, Math.floor(f0 / df - 0.5)), b = Math.min(last, Math.ceil(f1 / df + 0.5));
  for (let i = a; i <= b; i++) {
    const lo = Math.max(f0, i === 0 ? 0 : (i - 0.5) * df);
    const hi = Math.min(f1, i === last ? i * df : (i + 0.5) * df);
    // DC and Nyquist bins are half as wide and their A^2 is not a sine amplitude: 2 * 2.
    const edge = i === 0 || i === last ? 4 : 1;
    if (hi > lo) sum += p[i] * edge * (hi - lo);
  }
  return sum * psdFactor;
}

// Vertex of the parabola through (-1,a), (0,b), (1,c).
export function parabola(a, b, c) {
  const den = a - 2 * b + c;
  const d = den < 0 ? Math.max(-0.5, Math.min(0.5, (a - c) / (2 * den))) : 0;
  return { d, y: b - ((a - c) * d) / 4 };
}

// Strongest local maxima whose topographic prominence is at least minProm dB.
export function findPeaks(p, i0, i1, count, minProm) {
  const cand = [];
  i0 = Math.max(1, i0); i1 = Math.min(p.length - 2, i1);
  for (let i = i0; i <= i1; i++) if (p[i] > p[i - 1] && p[i] >= p[i + 1] && p[i] > 1e-18) cand.push(i);
  cand.sort((a, b) => p[b] - p[a]);
  const out = [], ratio = 10 ** (-minProm / 10);
  for (let c = 0; c < cand.length && c < 400 && out.length < count; c++) {
    const i = cand[c], need = p[i] * ratio;
    // Walk outwards: the level must fall by minProm before anything higher is met.
    let l = i - 1, r = i + 1;
    while (l >= 0 && p[l] <= p[i] && p[l] > need) l--;
    while (r < p.length && p[r] <= p[i] && p[r] > need) r++;
    if ((l >= 0 && p[l] > p[i]) || (r < p.length && p[r] > p[i])) continue;
    const q = parabola(db(p[i - 1]), db(p[i]), db(p[i + 1]));
    out.push({ bin: i + q.d, db: q.y });
  }
  return out;
}

const NOTES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
export function noteName(f) {
  if (!(f > 16)) return '';
  const m = 69 + 12 * Math.log2(f / 440), r = Math.round(m), c = Math.round((m - r) * 100);
  return `${NOTES[((r % 12) + 12) % 12]}${Math.floor(r / 12) - 1} ${c < 0 ? '−' : '+'}${Math.abs(c)}¢`;
}
