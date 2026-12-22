// Live 2D Fourier transform of the camera image.
import { S } from './settings.js';
import { RFFT2 } from './fft.js';
import { db, makeWindow, parabola } from './dsp.js';
import { CYCLIC, MAPS, css, pack } from './colormaps.js';
import { C, FONT, clamp, marker, num, ticks } from './plot.js';

const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
const STRIP = 18;

export class CameraMode {
  constructor(source) {
    this.source = source; this.s = S.camera; this.bandLabel = 'Radial'; this.radial = false;
    this.grab = canvas(1, 1);
    this.reset(); this.restart();
  }
  start() { this.restart(); return this.source.start(this.s.facing); }
  stop() { this.source.stop(); }
  restart() { this.key = ''; this.n = 0; this.p = null; this.panels = null; this.top = null; this.peaks = []; this.fps = 0; this.last = 0; this.has = false; }
  reset() { this.view = { x: -0.5, y: -0.5, z: 1 }; this.cursor = null; this.count = 0; }
  freeze(on) { this.frozen = on; }
  toggleBand() { this.radial = !this.radial; this.stale = true; return this.radial; }
  changed(key) {
    if (key === 'avg') this.count = 0;
    if (['auto', 'scale'].includes(key)) this.top = null;
    this.stale = true;
  }

  // ---- data -------------------------------------------------------------
  update(now, live) {
    const { s } = this, key = [s.size, s.window, s.mean, s.linear, s.crop].join();
    const frame = live ? this.source.read(now) : null;
    if (frame) { // keep the square that is analysed, so it can be frozen and re-analysed
      const m = Math.min(frame.w, frame.h);
      if (this.grab.width !== m) this.grab.width = this.grab.height = m;
      this.grab.getContext('2d').drawImage(frame.img, (frame.w - m) / 2, (frame.h - m) / 2, m, m, 0, 0, m, m);
      this.has = true;
      if (this.last) this.fps += 0.1 * (1000 / Math.max(1, now - this.last) - this.fps);
      this.last = now;
    }
    if (this.has && (frame || key !== this.key)) { this.transform(key, now); this.stale = true; }
    if (!this.stale || !this.p) return false;
    this.stale = false;
    this.render(now);
    return true;
  }

  transform(key, now) {
    const { s } = this, n = +s.size, h = n / 2;
    if (key !== this.key) {
      if (this.n !== n) {
        this.n = n; this.fft = new RFFT2(n); this.x = new Float32Array(n * n);
        this.p = new Float32Array((h + 1) * n); this.lev = new Uint8Array((h + 1) * n); this.ph = new Uint8Array((h + 1) * n);
        this.work = canvas(n, n); this.magImg = canvas(n, n); this.phImg = canvas(n, n);
        this.pix = new ImageData(n, n);
        this.rad = new Uint16Array((h + 1) * n);
        for (let u = 0; u <= h; u++) for (let v = 0; v < n; v++) this.rad[u * n + v] = Math.round(Math.hypot(u, v < h ? v : v - n));
        this.view = { x: -0.5, y: -0.5, z: 1 }; this.cursor = null;
      }
      this.w = makeWindow(s.window, n);
      this.norm = (2 / this.w.reduce((a, b) => a + b, 0) ** 2) ** 2; // |X|^2 -> squared sine amplitude
      this.lut = Float32Array.from({ length: 256 }, (_, i) => { const v = i / 255; return !s.linear ? v : v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
      this.key = key; this.count = 0; this.top = null;
    }
    const m = this.grab.width, c = s.crop === 'native' ? Math.min(n, m) : m;
    this.crop = c;
    const g = (this.workCtx ||= new WeakMap()).get(this.work) || this.work.getContext('2d', { willReadFrequently: true });
    this.workCtx.set(this.work, g);
    g.imageSmoothingQuality = 'high';
    g.drawImage(this.grab, (m - c) / 2, (m - c) / 2, c, c, 0, 0, n, n);
    const d = g.getImageData(0, 0, n, n).data, { x, lut, w } = this;
    let mean = 0;
    for (let i = 0, j = 0; i < x.length; i++, j += 4) mean += x[i] = 0.2126 * lut[d[j]] + 0.7152 * lut[d[j + 1]] + 0.0722 * lut[d[j + 2]];
    mean = s.mean ? mean / x.length : 0;
    for (let r = 0, i = 0; r < n; r++) for (let q = 0; q < n; q++, i++) x[i] = (x[i] - mean) * w[r] * w[q];
    this.fft.forward(x);
    const { re, im } = this.fft, { p, norm } = this;
    this.count++;
    const dt = (now - (this.lastT || now)) / 1000, tau = s.avg;
    this.lastT = now;
    const a = this.count === 1 || tau === '0' ? 1 : tau === 'inf' ? 1 / this.count : 1 - Math.exp(-dt / tau);
    for (let i = 0; i < p.length; i++) p[i] += a * (norm * (re[i] * re[i] + im[i] * im[i]) - p[i]);
  }

  // Turn stored power and phase into images, profile and peaks.
  render(now) {
    const { s, n, p, lev, ph, rad } = this, h = n / 2, { re, im } = this.fft;
    if (s.auto) {
      let m = 0;
      for (let i = 0; i < p.length; i++) if (p[i] > m && rad[i] > 2) m = p[i];
      const want = db(m);
      this.top = this.top === null || this.frozen ? want : this.top + (want - this.top) * (want > this.top ? 0.5 : 0.06);
    } else this.top = s.top;
    const lin = s.scale === 'lin', kl = 255 / 10 ** (this.top / 20), kd = 255 / s.range, k10 = kd * 10 * Math.LOG10E, o = 255 - this.top * kd;
    for (let i = 0; i < p.length; i++) {
      const v = lin ? kl * Math.sqrt(p[i]) : o + k10 * Math.log(p[i] + 1e-30);
      lev[i] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
    const wantPhase = s.view !== 'mag';
    if (wantPhase) for (let i = 0; i < ph.length; i++) ph[i] = Math.round((Math.atan2(im[i], re[i]) / (2 * Math.PI) + 0.5) * 256);
    if (s.view === 'combo') this.paint(this.magImg, this.comboTable(CYCLIC[s.phase]), true);
    else this.paint(this.magImg, MAPS[s.map], false);
    if (s.view === 'both') this.paint(this.phImg, CYCLIC[s.phase], null);

    const need = this.radial || s.peaks !== '0';
    if (need && (this.frozen || now - (this.slow || 0) > 120)) {
      this.slow = now;
      this.profile = this.radialMean();
      this.peaks = +s.peaks ? this.findPeaks(+s.peaks, s.prom) : [];
    } else if (!need) this.peaks = [];
  }

  comboTable(cyc) { // [phase * 256 + level]: hue from phase, brightness from magnitude
    if (this.comboFor === cyc) return this.combo;
    const t = new Uint32Array(65536);
    for (let a = 0; a < 256; a++) for (let l = 0; l < 256; l++) {
      const c = cyc[a], f = l / 255;
      t[a * 256 + l] = pack((c & 255) * f, ((c >> 8) & 255) * f, ((c >> 16) & 255) * f);
    }
    this.comboFor = cyc;
    return (this.combo = t);
  }

  // mode: false = level only, true = level and phase, null = phase only.
  // The left half follows from X(-k) = conj X(k).
  paint(target, table, mode) {
    const { n, lev, ph, pix } = this, h = n / 2, out = (this.out32 = new Uint32Array(pix.data.buffer));
    for (let y = 0, j = 0; y < n; y++) {
      const v = (y + h) & (n - 1), vm = (n - v) & (n - 1);
      for (let x = 0; x < n; x++, j++) {
        const conj = x < h, i = conj ? (h - x) * n + vm : (x - h) * n + v;
        if (mode === false) out[j] = table[lev[i]];
        else {
          const a = conj ? (256 - ph[i]) & 255 : ph[i];
          out[j] = mode ? table[a * 256 + lev[i]] : table[a];
        }
      }
    }
    target.getContext('2d').putImageData(pix, 0, 0);
  }

  // Mean power on rings of equal |k|. Columns 0 and n/2 occur once in the full plane, the rest twice.
  radialMean() {
    const { n, p, rad } = this, h = n / 2, len = Math.ceil(h * Math.SQRT2) + 2;
    const sum = new Float64Array(len), cnt = new Float64Array(len);
    for (let i = 0; i < p.length; i++) { const w = i < n || i >= h * n ? 1 : 2; sum[rad[i]] += w * p[i]; cnt[rad[i]] += w; }
    return sum.map((v, i) => (cnt[i] ? v / cnt[i] : 0));
  }

  // Natural images fall off steeply with |k|, so peaks are judged against their ring's mean.
  findPeaks(count, prom) {
    const { n, p, rad, profile } = this, h = n / 2, min = 10 ** (prom / 10), c = [];
    for (let u = 0; u < h; u++) for (let v = 0; v < n; v++) {
      const i = u * n + v, q = p[i];
      if (rad[i] < 4 || q < 1e-12 || q < min * profile[rad[i]] || (u === 0 && v > h) || v === h) continue;
      const up = u * n + ((v + 1) & (n - 1)), dn = u * n + ((v - 1) & (n - 1));
      const L = u ? (u - 1) * n + v : n + ((n - v) & (n - 1)), R = (u + 1) * n + v;
      if (q <= p[up] || q < p[dn] || q <= p[L] || q < p[R]) continue;
      const a = parabola(db(p[L]), db(q), db(p[R])), b = parabola(db(p[dn]), db(q), db(p[up]));
      c.push({ u: u + a.d, v: (v < h ? v : v - n) + b.d, db: a.y + b.y - db(q), i });
    }
    c.sort((a, b) => b.db - a.db);
    const out = [];
    for (const q of c) {
      if (out.length >= count) break;
      if (out.every((r) => Math.hypot(q.u - r.u, q.v - r.v) > 5)) out.push(q);
    }
    return out;
  }

  at(u, v) { // level and phase at integer frequency (u right, v down)
    const { n } = this, c = u < 0, i = Math.abs(u) * n + (((c ? -v : v) + n) & (n - 1));
    return { db: db(this.p[i]), ph: (c ? -1 : 1) * Math.atan2(this.fft.im[i], this.fft.re[i]) };
  }

  // ---- drawing ----------------------------------------------------------
  layout(W, H) {
    const m = this.s.view === 'both' ? 2 : 1, gap = 6, img = this.s.image;
    let best = null;
    for (const vert of [true, false]) for (let s = 60; s <= Math.max(W, H); s += 2) {
      const w = vert ? s : m * s + (m - 1) * gap, h = vert ? m * (s + STRIP) + (m - 1) * gap : s + STRIP;
      if (w > W || h > H) break;
      const right = Math.min(W - w - gap, H), below = Math.min(H - h - gap, W), c = img ? Math.max(right, below) : 0;
      if (img && c < 84) continue;
      const score = s * Math.sqrt(m) + 0.4 * c;
      if (!best || score > best.score) best = { score, s, vert, w, h, c, side: right > below };
    }
    if (!best) return { panels: [], cam: null };
    const { s, vert, w, h, c, side } = best;
    const totW = side && img ? w + gap + c : w, totH = !side && img ? h + gap + c : h;
    const X = (W - totW) / 2, Y = (H - totH) / 2, ox = side || !img ? X : (W - w) / 2;
    const panels = Array.from({ length: m }, (_, i) => ({ x: ox + (vert ? 0 : i * (s + gap)), y: Y + (vert ? i * (s + STRIP + gap) : 0), s }));
    return { panels, cam: img ? (side ? { x: X + w + gap, y: Y, s: c } : { x: (W - c) / 2, y: Y + h + gap, s: c }) : null };
  }

  draw(g, W, H) {
    if (!this.p) return;
    const rh = this.radial ? 130 : 0, { panels, cam } = this.layout(W, H - rh), { n, s } = this;
    this.panels = panels;
    g.font = FONT;
    const src = n / this.view.z, sx = n / 2 + 0.5 + this.view.x - src / 2, sy = n / 2 + 0.5 + this.view.y - src / 2;
    panels.forEach((b, i) => {
      const phase = i === 1;
      g.imageSmoothingEnabled = (b.s * g.dpr) / src < 1.5; // show true bins once enlarged
      g.save(); g.beginPath(); g.rect(b.x, b.y, b.s, b.s); g.clip();
      g.drawImage(phase ? this.phImg : this.magImg, sx, sy, src, src, b.x, b.y, b.s, b.s);
      const P = (u, v) => [b.x + ((u + n / 2 + 0.5 - sx) / src) * b.s, b.y + ((v + n / 2 + 0.5 - sy) / src) * b.s];
      this.peaks.forEach((q, j) => { marker(g, ...P(q.u, q.v), j + 1); marker(g, ...P(-q.u, -q.v), j + 1); });
      if (this.cursor) {
        const [x, y] = P(this.cursor.u, this.cursor.v);
        g.strokeStyle = '#000'; g.lineWidth = 3;
        for (let pass = 0; pass < 2; pass++) {
          g.beginPath(); g.moveTo(x - 14, y); g.lineTo(x - 4, y); g.moveTo(x + 4, y); g.lineTo(x + 14, y); g.moveTo(x, y - 14); g.lineTo(x, y - 4); g.moveTo(x, y + 4); g.lineTo(x, y + 14); g.stroke();
          g.strokeStyle = '#fff'; g.lineWidth = 1.2;
        }
      }
      g.restore();
      this.strip(g, b, phase, src);
    });
    if (cam) {
      g.imageSmoothingEnabled = true;
      const m = this.grab.width, c = this.crop;
      g.drawImage(this.grab, (m - c) / 2, (m - c) / 2, c, c, cam.x, cam.y, cam.s, cam.s);
    }
    if (this.radial && this.profile) this.drawRadial(g, W, H - rh, rh);
  }

  strip(g, b, phase, src) {
    const { s, n } = this, y = b.y + b.s + 4, bw = Math.min(90, b.s * 0.3);
    g.font = FONT; g.textBaseline = 'top'; g.fillStyle = C.text;
    const bar = (table, right, lo, hi) => {
      g.textAlign = 'right'; g.fillStyle = C.text;
      g.fillText(hi, right, y);
      const x1 = right - g.measureText(hi).width - 4, x0 = x1 - bw;
      const grad = g.createLinearGradient(x0, 0, x1, 0);
      for (let i = 0; i <= 16; i++) grad.addColorStop(i / 16, css(table[Math.min(255, i * 16)]));
      g.fillStyle = grad; g.fillRect(x0, y + 1, bw, 9);
      g.fillStyle = C.text; g.fillText(lo, x0 - 4, y);
      return x0 - 4 - g.measureText(lo).width;
    };
    let left;
    if (phase || s.view === 'combo') left = bar(CYCLIC[s.phase], b.x + b.s - 6, '−π', 'π');
    else if (s.scale === 'lin') left = bar(MAPS[s.map], b.x + b.s - 6, '0', num(10 ** (this.top / 20), 2));
    else left = bar(MAPS[s.map], b.x + b.s - 6, String(Math.round(this.top - s.range)).replace('-', '−'), `${Math.round(this.top)} dB`.replace('-', '−'));
    const t = this.view.z > 1.01 ? `width ${num(src / n)} cyc/px` : '±0.5 cyc/px';
    g.textAlign = 'left';
    if (b.x + 6 + g.measureText(t).width < left - 6) g.fillText(t, b.x + 6, y);
  }

  drawRadial(g, W, y, h) {
    const x0 = 40, w = W - x0 - 10, top = y + 8, ph = h - 28, { n, profile } = this, N = n / 2;
    let hi = -Infinity, lo = Infinity;
    for (let i = 1; i <= N; i++) { const v = Math.max(-160, db(profile[i])); if (v > hi) hi = v; if (v < lo) lo = v; }
    hi = Math.ceil(hi / 10) * 10; lo = Math.min(hi - 10, Math.floor(lo / 10) * 10);
    const Y = (v) => top + ((hi - v) / (hi - lo)) * ph;
    g.font = FONT; g.lineWidth = 1; g.textAlign = 'right'; g.textBaseline = 'middle';
    for (const t of ticks(lo, hi, 3)) { g.strokeStyle = C.grid; g.beginPath(); g.moveTo(x0, Y(t)); g.lineTo(x0 + w, Y(t)); g.stroke(); g.fillStyle = C.text; g.fillText(num(t), x0 - 5, Y(t)); }
    g.textAlign = 'center'; g.textBaseline = 'top';
    for (const t of [0, 0.1, 0.2, 0.3, 0.4]) g.fillText(num(t), x0 + (t / 0.5) * w, top + ph + 5);
    g.textAlign = 'right'; g.fillText('cyc/px', x0 + w, top + ph + 5);
    g.fillText('Ring mean, dB', x0 + w - 2, top);
    g.strokeStyle = C.trace; g.lineWidth = 1.5; g.beginPath();
    for (let i = 1; i <= N; i++) g.lineTo(x0 + (i / N) * w, Y(Math.max(-160, db(profile[i]))));
    g.stroke();
    if (this.cursor) {
      const x = x0 + (Math.hypot(this.cursor.u, this.cursor.v) / N) * w;
      if (x <= x0 + w) { g.strokeStyle = '#fff'; g.lineWidth = 1; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(x, top); g.lineTo(x, top + ph); g.stroke(); g.setLineDash([]); }
    }
  }

  // ---- interaction ------------------------------------------------------
  hit(x, y) { return this.panels?.find((b) => x >= b.x && x <= b.x + b.s && y >= b.y && y <= b.y + b.s); }
  toK(b, x, y) { const k = this.n / this.view.z / b.s; return { u: (x - b.x - b.s / 2) * k + this.view.x, v: (y - b.y - b.s / 2) * k + this.view.y }; }
  down(x, y) { this.active = this.hit(x, y); return null; }
  tap(x, y) {
    const b = this.hit(x, y);
    if (!b) return;
    const k = this.toK(b, x, y), h = this.n / 2, c = { u: clamp(Math.round(k.u), -h, h - 1), v: clamp(Math.round(k.v), -h, h - 1) };
    const near = this.cursor && Math.hypot(c.u - this.cursor.u, c.v - this.cursor.v) * (b.s * this.view.z / this.n) < 14;
    this.cursor = near ? null : c;
  }
  double(x, y) { if (this.hit(x, y)) { this.view = { x: -0.5, y: -0.5, z: 1 }; this.cursor = null; } }
  pan(dx, dy) { if (this.active) this.move(1, 0, 0, dx, dy); }
  pinch(k, x, y, dx, dy) { const b = (this.active = this.hit(x, y) || this.active); if (b) this.move(k, x - b.x - b.s / 2, y - b.y - b.s / 2, dx, dy); }
  move(k, x, y, dx, dy) {
    const v = this.view, a = this.n / v.z / this.active.s;
    v.z = clamp(v.z * k, 1, this.n / 16);
    const b = this.n / v.z / this.active.s, lim = (this.n - this.n / v.z) / 2;
    // Keep the point under the fingers fixed; stay inside the image.
    v.x = clamp(v.x + x * (a - b) - dx * b, -lim - 0.5, lim - 0.5);
    v.y = clamp(v.y + y * (a - b) - dy * b, -lim - 0.5, lim - 0.5);
    if (v.z === 1) v.x = v.y = -0.5;
  }

  // ---- text -------------------------------------------------------------
  info() {
    if (!this.p) return '';
    const m = this.grab.width;
    return `${this.n}² from ${this.crop} × ${this.crop} px${this.crop < m ? ' centre' : ''} · ${this.frozen ? 'frozen' : `${Math.round(this.fps)} fps`}`;
  }
  describe(u, v, level) {
    const f = Math.hypot(u, v) / this.n;
    let a = (Math.atan2(-v, u) * 180) / Math.PI;
    if (a > 90.001) a -= 180; else if (a <= -90) a += 180;
    return `${num(f)} cyc/px · period ${f ? num(1 / f) : '∞'} px · ${a.toFixed(1).replace('-', '−')}° · ${level.toFixed(1).replace('-', '−')} dB`;
  }
  readout() {
    if (!this.p) return [];
    const out = [];
    if (this.cursor) {
      const { u, v } = this.cursor, q = this.at(u, v);
      out.push(['+', `${this.describe(u, v, q.db)} · φ ${num(q.ph / Math.PI, 2)}π`, true]);
    }
    this.peaks.forEach((q, i) => out.push([i + 1, this.describe(q.u, q.v, q.db)]));
    return out;
  }
  csv() { // full plane, one line per vertical frequency, amplitude in dB
    if (!this.p) return null;
    const { n } = this, h = n / 2, f = (i) => ((i - h) / n).toFixed(6);
    const rows = [`fy\\fx [cyc/px]; dB,${Array.from({ length: n }, (_, x) => f(x)).join()}`];
    for (let y = 0; y < n; y++) rows.push(`${f(y)},${Array.from({ length: n }, (_, x) => this.at(x - h, y - h).db.toFixed(2)).join()}`);
    return rows.join('\n');
  }
}
