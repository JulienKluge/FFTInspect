// Spectrum, waveform and spectrogram for one-dimensional signals (audio and motion).
import { S } from './settings.js';
import { Analyzer, bandPower, db, findPeaks, noteName } from './dsp.js';
import { MAPS, pack } from './colormaps.js';
import { C, FONT, clamp, hz, logTicks, marker, num, tickHz, ticks } from './plot.js';

const EMPTY = pack(13, 16, 20); // page background, for times not recorded yet
const ROWS = 360; // spectrogram time resolution
const nice = (v) => { const m = 10 ** Math.floor(Math.log10(v)); return [1, 2, 5, 10].find((q) => q * m >= v * 0.9999) * m; };

export class LineMode {
  constructor(kind, source) {
    this.kind = kind; this.source = source; this.s = S[kind];
    this.bandLabel = 'Band';
    this.reset();
  }

  start() { return this.source.start(); }
  stop() { this.source.stop(); }
  freeze(on) { this.source.paused = on; }

  reset() { this.view = null; this.cursor = null; this.restart(); }
  restart() { this.key = ''; this.top = null; this.peaks = []; }
  toggleBand() {
    if (this.band) this.band = null;
    else { const [a, b] = this.range(); this.band = [this.inv(this.ax(a) * 0.65 + this.ax(b) * 0.35), this.inv(this.ax(a) * 0.35 + this.ax(b) * 0.65)]; }
    return !!this.band;
  }
  changed(key) {
    if (key === 'axis') this.view = null;
    if (['auto', 'scale', 'quantity', 'top', 'range', 'hold'].includes(key)) this.top = null;
    if (key === 'hold') this.hold = null;
    if (key === 'avg') this.count = 0;
    this.peakTime = 0;
  }

  // ---- data -------------------------------------------------------------
  channels() {
    const { source, s, kind } = this;
    if (kind === 'audio') return { sig: [source.buf], end: source.max, avail: source.max };
    const d = source.data[s.sensor];
    let sig;
    if (s.channel === 'xyz') sig = d;
    else if (s.channel === 'mag') {
      this.mag ||= new Float32Array(source.cap);
      for (let i = Math.max(0, source.n - s.size); i < source.n; i++) this.mag[i] = Math.hypot(d[0][i], d[1][i], d[2][i]);
      sig = [this.mag];
    } else sig = [d['xyz'.indexOf(s.channel)]];
    return { sig, end: source.n, avail: source.n };
  }

  update(now, live) {
    const { s, source } = this, fresh = live && source.read(now), size = +s.size;
    const key = [s.size, s.window, s.pad, s.sensor, s.channel, s.mean].join();
    if (!fresh && key === this.key) return false;
    const { sig, end, avail } = this.channels(), len = Math.min(size, avail);
    if (len < 16) return false;
    const nfft = Math.max(size, Math.min(size * s.pad, 65536));
    if (key !== this.key) {
      this.key = key; this.an = null; this.count = 0; this.hold = null; this.peaks = []; this.peakTime = 0;
      this.p = sig.map(() => new Float64Array(nfft / 2 + 1));
      this.tmp = new Float64Array(nfft / 2 + 1);
      this.total = sig.length > 1 ? new Float64Array(nfft / 2 + 1) : this.p[0];
      this.hist = null;
    }
    // Until enough motion samples exist, use what is there and zero-pad.
    if (!this.an || this.an.len !== len) this.an = new Analyzer(len, nfft, s.window);
    this.sig = sig; this.end = end; this.len = len;
    this.fs = source.fs; this.df = this.fs / nfft;

    this.count = fresh ? this.count + 1 : 1;
    const tau = s.avg, dt = (now - (this.last || now)) / 1000;
    this.last = now;
    const a = this.count === 1 || tau === '0' ? 1 : tau === 'inf' ? 1 / this.count : 1 - Math.exp(-dt / tau);
    if (s.hold && !this.hold) this.hold = sig.map(() => new Float64Array(nfft / 2 + 1));
    sig.forEach((x, c) => {
      const p = this.p[c], q = this.tmp;
      this.an.compute(x, end - len, q, s.mean);
      for (let i = 0; i < p.length; i++) p[i] += a * (q[i] - p[i]);
      if (s.hold) { const h = this.hold[c]; for (let i = 0; i < p.length; i++) if (p[i] > h[i]) h[i] = p[i]; }
    });
    if (sig.length > 1) for (let i = 0; i < this.total.length; i++) this.total[i] = this.p[0][i] + this.p[1][i] + this.p[2][i];
    if (s.waterfall && fresh) this.record(now);
    return true;
  }

  // Append spectrogram rows (dB x 100 in Int16) at a fixed time step.
  record(now) {
    const bins = this.total.length, step = (this.s.span * 1000) / ROWS;
    if (!this.hist || this.histSpan !== this.s.span) {
      this.hist = new Int16Array(bins * ROWS).fill(-32768);
      this.histSpan = this.s.span; this.head = 0; this.histTime = now - step; this.img = null; this.newRows = 0;
    }
    const n = Math.min(ROWS, Math.floor((now - this.histTime) / step));
    if (n < 1) return;
    this.histTime += Math.floor((now - this.histTime) / step) * step;
    const first = this.head * bins;
    for (let i = 0; i < bins; i++) this.hist[first + i] = clamp(100 * db(this.total[i]), -32767, 32767);
    for (let r = 1; r < n; r++) this.hist.copyWithin(((this.head + r) % ROWS) * bins, first, first + bins);
    this.head = (this.head + n) % ROWS;
    this.newRows = Math.min(ROWS, (this.newRows || 0) + n);
  }

  // ---- axes and units ---------------------------------------------------
  get log() { return this.s.axis === 'log'; }
  ax(f) { return this.log ? Math.log(f) : f; }
  inv(u) { return this.log ? Math.exp(u) : u; }
  full() { const fs = this.fs || this.source.fs; return [this.log ? (this.kind === 'audio' ? 20 : fs / this.s.size) : 0, fs / 2]; }
  range() {
    const [a, b] = this.full();
    return this.view ? [Math.max(a, this.view[0]), Math.min(b, this.view[1])] : [a, b];
  }
  X(f) { const [a, b] = this.range(), A = this.ax(a), { x0, w } = this.box; return x0 + ((this.ax(f) - A) / (this.ax(b) - A)) * w; }
  F(x) { const [a, b] = this.range(), A = this.ax(a), { x0, w } = this.box; return this.inv(A + ((x - x0) / w) * (this.ax(b) - A)); }
  // dB to add to the stored amplitude to get the displayed quantity.
  // Audio density is relative to a full-scale sine (mean square 1/2), as is dBFS.
  get offset() { return this.s.quantity === 'amp' ? 0 : db(this.an.psdFactor(this.fs) * (this.kind === 'audio' ? 2 : 1)); }
  get unit() {
    const psd = this.s.quantity === 'psd', lin = this.s.scale === 'lin';
    if (this.kind === 'audio') return lin ? (psd ? 'FS/√Hz' : 'FS') : psd ? 'dBFS/Hz' : 'dBFS';
    const u = (this.s.sensor === 'gyro' ? '°/s' : 'm/s²') + (psd ? '/√Hz' : '');
    return lin ? u : `dB re 1 ${u}`;
  }
  level(d) { return this.s.scale === 'lin' ? `${num(10 ** (d / 20))} ${this.unit}` : `${d.toFixed(1).replace('-', '−')} ${this.unit}`; }

  setTop(now) {
    const { s } = this;
    if (!s.auto) { this.top = s.top; return; }
    const [a, b] = this.range(), i0 = Math.max(1, Math.floor(a / this.df)), i1 = Math.min(this.total.length - 1, Math.ceil(b / this.df));
    let m = 0;
    for (const p of this.hold || (this.p.length > 1 ? this.p : [this.total])) for (let i = i0; i <= i1; i++) if (p[i] > m) m = p[i];
    const d = Math.max(db(m), -140) + this.offset;
    const want = s.scale === 'lin' ? 20 * Math.log10(nice(10 ** (d / 20) * 1.05)) : Math.ceil((d + 3) / 5) * 5;
    // Rise at once, fall only after the lower level has lasted a while.
    if (this.top === null || want >= this.top) { this.top = want; this.topTime = now; }
    else if (now - this.topTime > 1200) { this.top = want; this.topTime = now; }
  }
  frac(d) { return this.s.scale === 'lin' ? 10 ** ((d - this.top) / 20) : 1 + (d - this.top) / this.s.range; }

  // ---- drawing ----------------------------------------------------------
  draw(g, W, H, now) {
    const { s } = this, box = (this.box = { x0: 44, w: W - 44 - 10 });
    if (!this.p) {
      g.fillStyle = C.text; g.font = FONT; g.textAlign = 'center';
      g.fillText('Collecting samples…', W / 2, H / 2);
      return;
    }
    this.setTop(now);
    if (now - (this.peakTime || 0) > 120) {
      this.peakTime = now;
      const [a, b] = this.range();
      this.peaks = findPeaks(this.total, Math.ceil(a / this.df), Math.floor(b / this.df), +s.peaks, s.prom);
    }
    const freq = s.spectrum || s.waterfall, axisH = freq ? 20 : 0, room = H - axisH - 8;
    const share = [s.trace && (freq ? 0.24 : 1), s.spectrum && 0.42, s.waterfall && 0.42].map((v) => v || 0);
    const sum = share[0] + share[1] + share[2] || 1, h = share.map((v) => (v / sum) * room);
    let y = 8;
    g.font = FONT;
    if (s.trace) { this.drawTrace(g, y, h[0] - 14); y += h[0]; }
    this.freqTop = y;
    if (s.spectrum) { this.drawSpectrum(g, y, h[1]); y += h[1]; }
    if (freq && s.spectrum) { this.drawFreqAxis(g, y); y += axisH; }
    if (s.waterfall) { this.drawWaterfall(g, y, h[2]); y += h[2]; }
    if (freq && !s.spectrum) this.drawFreqAxis(g, y);
    this.freqEnd = y;
    if (freq) this.drawMarks(g, this.freqTop, y);
  }

  drawTrace(g, y, h) {
    const { x0, w } = this.box, audio = this.kind === 'audio', n = audio ? 1024 : this.len;
    let start = this.end - n;
    if (audio) { // trigger on a rising zero crossing so the waveform stands still
      const x = this.sig[0];
      for (let i = this.end - 2 * n; i < this.end - n; i++) if (x[i] <= 0 && x[i + 1] > 0) { start = i; break; }
    }
    let lo = Infinity, hi = -Infinity;
    for (const x of this.sig) for (let i = start; i < start + n; i++) { if (x[i] < lo) lo = x[i]; if (x[i] > hi) hi = x[i]; }
    const floor = audio ? 0.001 : 0.02;
    if (audio) { hi = Math.max(hi, -lo, floor); lo = -hi; }
    else { const mid = (hi + lo) / 2, r = Math.max((hi - lo) / 2, floor) * 1.05; lo = mid - r; hi = mid + r; }
    const Y = (v) => y + h - ((v - lo) / (hi - lo)) * h;
    g.textAlign = 'right'; g.textBaseline = 'middle';
    for (const t of ticks(lo, hi, 3)) this.hline(g, Y(t), num(t));
    this.sig.forEach((x, c) => {
      g.strokeStyle = this.colour(c); g.lineWidth = 1.25; g.beginPath();
      for (let i = 0; i < n; i++) g.lineTo(x0 + (i / (n - 1)) * w, Y(x[start + i]));
      g.stroke();
    });
    const T = n / this.fs;
    g.fillStyle = C.text; g.textAlign = 'right'; g.textBaseline = 'top';
    g.fillText(T < 1 ? `${num(T * 1000)} ms` : `${num(T)} s`, x0 + w, y + h + 1);
    this.legend(g, x0, y + h + 1);
  }

  colour(c) { return this.kind === 'motion' && this.s.channel === 'xyz' ? C.xyz[c] : C.trace; }
  legend(g, x, y) {
    if (this.sig.length < 2) return;
    g.textAlign = 'left'; g.textBaseline = 'top';
    ['X', 'Y', 'Z'].forEach((t, c) => { g.fillStyle = C.xyz[c]; g.fillRect(x + c * 34, y + 5, 12, 2.5); g.fillStyle = C.bright; g.fillText(t, x + c * 34 + 16, y); });
  }
  hline(g, y, label) {
    const { x0, w } = this.box;
    g.strokeStyle = C.grid; g.lineWidth = 1; g.beginPath(); g.moveTo(x0, y); g.lineTo(x0 + w, y); g.stroke();
    g.fillStyle = C.text; g.fillText(label, x0 - 5, y);
  }

  drawFreqAxis(g, y) {
    const [a, b] = this.range(), { x0, w } = this.box, lin = !this.log;
    g.fillStyle = C.text; g.textAlign = 'center'; g.textBaseline = 'top';
    let last = -99;
    for (const f of lin ? ticks(a, b, 6) : logTicks(a, b)) {
      const x = this.X(f);
      if (x - last < 30 || x > x0 + w - 30) continue;
      last = x;
      g.fillText(tickHz(f), x, y + 4);
    }
    g.textAlign = 'right'; g.fillText('Hz', x0 + w, y + 4);
  }

  drawSpectrum(g, y, h) {
    const { s, df } = this, { x0, w } = this.box, [a, b] = this.range(), off = this.offset;
    g.textAlign = 'right'; g.textBaseline = 'middle';
    const n = Math.max(2, Math.round(h / 38));
    if (s.scale === 'lin') { const m = 10 ** (this.top / 20); for (const t of ticks(0, m, n)) this.hline(g, y + h - (t / m) * h, num(t)); }
    else for (const t of ticks(this.top - s.range, this.top, n)) this.hline(g, y + h * (1 - this.frac(t)), num(t));
    g.strokeStyle = C.grid; g.beginPath();
    for (const f of this.log ? logTicks(a, b) : ticks(a, b, 6)) { const x = this.X(f); g.moveTo(x, y); g.lineTo(x, y + h); }
    g.stroke();
    g.save(); g.beginPath(); g.rect(x0, y, w, h); g.clip();
    const i0 = Math.max(0, Math.floor(a / df)), i1 = Math.min(this.total.length - 1, Math.ceil(b / df));
    const A = this.ax(a), k = w / (this.ax(b) - A);
    const trace = (p, colour, width, fill) => {
      g.beginPath();
      let col = -1e9, m = 0, first = null, px = 0;
      const emit = () => { const Y = y + h * (1 - this.frac(db(m) + off)); g.lineTo(px, clamp(Y, y - 20, y + h + 20)); };
      for (let i = i0; i <= i1; i++) { // bins sharing a half pixel are merged by their maximum
        const x = x0 + (this.ax(Math.max(i, 1e-3) * df) - A) * k, q = Math.floor(x * 2);
        if (q === col) { if (p[i] > m) m = p[i]; continue; }
        if (col > -1e9) { emit(); first ??= px; }
        col = q; m = p[i]; px = x;
      }
      emit(); first ??= px;
      g.strokeStyle = colour; g.lineWidth = width; g.lineJoin = 'round'; g.stroke();
      if (fill) { g.lineTo(px, y + h + 30); g.lineTo(first, y + h + 30); g.globalAlpha = 0.14; g.fillStyle = colour; g.fill(); g.globalAlpha = 1; }
    };
    if (s.hold && this.hold) this.hold.forEach((p, c) => { g.globalAlpha = 0.55; trace(p, this.hold.length > 1 ? this.colour(c) : C.hold, 1); g.globalAlpha = 1; });
    this.p.forEach((p, c) => trace(p, this.colour(c), 1.4, this.p.length === 1));
    g.restore();
    if (!s.trace) this.legend(g, x0 + 6, y + 2);
    this.peaks.forEach((q, i) => {
      const x = this.X(q.bin * df);
      if (x >= x0 && x <= x0 + w) marker(g, x, clamp(y + h * (1 - this.frac(q.db + off)), y + 16, y + h - 4), i + 1);
    });
    g.fillStyle = C.text; g.textAlign = 'right'; g.textBaseline = 'top'; g.font = FONT;
    g.fillText(this.unit, x0 + w - 4, y + 3);
  }

  drawWaterfall(g, y, h) {
    const { s, df } = this, { x0, w } = this.box, bins = this.total.length;
    if (!this.hist) return;
    const [a, b] = this.range(), off = this.offset, W = Math.round(w * 1.5);
    const sig = [a, b, s.axis, W, df, s.map, this.top, s.range, s.scale, off].join();
    if (!this.img || this.imgSig !== sig) {
      if (!this.img || this.img.width !== W) {
        this.img = Object.assign(document.createElement('canvas'), { width: W, height: ROWS });
        this.row = new ImageData(W, 1); this.row32 = new Uint32Array(this.row.data.buffer);
        this.edge = new Float32Array(W + 1);
      }
      for (let i = 0; i <= W; i++) this.edge[i] = this.F(x0 + (i / W) * w) / df;
      this.imgSig = sig; this.newRows = ROWS;
    }
    const ctx = this.img.getContext('2d'), map = MAPS[s.map], { edge, row32, hist } = this;
    for (let r = 0; r < this.newRows; r++) {
      const line = (this.head - 1 - r + 2 * ROWS) % ROWS, o = line * bins;
      for (let i = 0; i < W; i++) {
        const lo = Math.ceil(edge[i]), hi = Math.min(bins - 1, Math.floor(edge[i + 1]));
        let v;
        if (hi < lo) {
          const c = clamp((edge[i] + edge[i + 1]) / 2, 0, bins - 1), j = Math.min(bins - 2, Math.floor(c));
          v = hist[o + j] + (c - j) * (hist[o + j + 1] - hist[o + j]);
        } else { v = hist[o + lo]; for (let j = lo + 1; j <= hi; j++) if (hist[o + j] > v) v = hist[o + j]; }
        row32[i] = v < -32767 ? EMPTY : map[clamp(Math.floor(256 * this.frac(v / 100 + off)), 0, 255)];
      }
      ctx.putImageData(this.row, 0, line);
    }
    this.newRows = 0;
    // The ring buffer is drawn in two pieces, flipped so the newest row is on top.
    const rh = h / ROWS, H = this.head;
    g.save(); g.translate(x0, y + h); g.scale(1, -1);
    if (ROWS - H) g.drawImage(this.img, 0, H, W, ROWS - H, 0, 0, w, (ROWS - H) * rh);
    if (H) g.drawImage(this.img, 0, 0, W, H, 0, (ROWS - H) * rh, w, H * rh);
    g.restore();
    g.fillStyle = C.text; g.textAlign = 'right'; g.textBaseline = 'middle';
    g.fillText('0 s', x0 - 5, y + 6); g.fillText(`−${s.span} s`, x0 - 5, y + h - 6);
  }

  drawMarks(g, y0, y1) {
    const { x0, w } = this.box, X = (f) => clamp(this.X(f), x0, x0 + w);
    if (this.band) {
      const [a, b] = this.band.map(X);
      g.fillStyle = 'rgba(255,255,255,.13)'; g.fillRect(a, y0, b - a, y1 - y0);
      g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.beginPath();
      for (const x of [a, b]) { g.moveTo(x, y0); g.lineTo(x, y1); }
      g.stroke();
      g.fillStyle = '#fff';
      for (const x of [a, b]) { g.beginPath(); g.arc(x, y0 + (y1 - y0) * 0.3, 6, 0, 7); g.fill(); }
    }
    if (this.cursor !== null) {
      const x = this.X(this.cursor);
      if (x >= x0 && x <= x0 + w) { g.strokeStyle = '#fff'; g.lineWidth = 1; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(x, y0); g.lineTo(x, y1); g.stroke(); g.setLineDash([]); }
    }
  }

  // ---- interaction ------------------------------------------------------
  inPlot(y) { return this.p && y >= this.freqTop - 5 && y <= this.freqEnd + 5; }
  down(x, y) {
    if (!this.p || !this.inPlot(y)) return null;
    const set = (fn) => (px) => { const [a, b] = this.range(); fn(clamp(this.F(px), a, b)); };
    if (this.band) {
      const d = this.band.map((f) => Math.abs(this.X(f) - x)), i = d[0] < d[1] ? 0 : 1;
      if (d[i] < 24) {
        let e = i;
        return set((f) => { this.band[e] = f; if (this.band[0] > this.band[1]) { this.band.reverse(); e = 1 - e; } });
      }
    }
    if (this.cursor !== null && Math.abs(this.X(this.cursor) - x) < 20) return set((f) => { this.cursor = f; });
    return null;
  }
  tap(x, y) {
    if (!this.inPlot(y)) return;
    if (this.cursor !== null && Math.abs(this.X(this.cursor) - x) < 14) { this.cursor = null; return; }
    const [a, b] = this.range();
    this.cursor = clamp(this.F(x), a, b);
  }
  double() { this.view = null; this.cursor = null; }
  pan(dx) { if (this.p) this.zoom(1, 0, dx); }
  pinch(k, x, y, dx) { if (this.p) this.zoom(k, x, dx); }
  zoom(k, x, dx) {
    const { x0, w } = this.box, [fa, fb] = this.full().map((f) => this.ax(f)), [a, b] = this.range().map((f) => this.ax(f));
    const t = (x - x0) / w, min = this.log ? 0.02 : 8 * this.df;
    const width = clamp((b - a) / k, Math.min(min, fb - fa), fb - fa), c = a + t * (b - a);
    const lo = clamp(c - t * width - (dx / w) * width, fa, fb - width);
    this.view = width >= (fb - fa) * 0.999 ? null : [this.inv(lo), this.inv(lo + width)];
  }

  // ---- text -------------------------------------------------------------
  info() {
    if (!this.p) return '';
    const T = this.len / this.fs, wait = this.len < +this.s.size ? ` · filling ${this.len}/${this.s.size}` : '';
    return `${this.fs >= 1000 ? `${num(this.fs / 1000, 4)} kHz` : `${this.fs.toFixed(1)} Hz`} sampling · Δf ${num(1 / T)} Hz · window ${T < 1 ? `${num(T * 1000)} ms` : `${num(T)} s`}${wait}`;
  }
  readout() {
    if (!this.p) return [];
    const out = [], { df } = this, off = this.offset, note = (f) => (this.kind === 'audio' ? ` · ${noteName(f)}` : '');
    if (this.band) {
      const [a, b] = this.band, k = this.an.psdFactor(this.fs), p = bandPower(this.total, df, k, a, b), all = bandPower(this.total, df, k, 0, this.fs / 2);
      const u = this.s.sensor === 'gyro' ? '°/s' : 'm/s²';
      const v = this.kind === 'audio' ? `${db(2 * p).toFixed(1).replace('-', '−')} dBFS` : `${num(Math.sqrt(p))} ${u} RMS`;
      out.push(['∫', `${hz(a, df)} – ${hz(b, df)}: ${v} (${num((100 * p) / (all || 1))} %)`, true]);
    }
    if (this.cursor !== null) {
      const c = clamp(this.cursor / df, 0, this.total.length - 1.001), i = Math.floor(c), l = db(this.total[i]) + (c - i) * (db(this.total[i + 1]) - db(this.total[i]));
      out.push(['┆', `${hz(this.cursor, df)} · ${this.level(l + off)}${note(this.cursor)}`, true]);
    }
    this.peaks.forEach((q, i) => out.push([i + 1, `${hz(q.bin * df, df / 10)} · ${this.level(q.db + off)}${note(q.bin * df)}`]));
    return out;
  }
  csv() {
    if (!this.p) return null;
    const off = this.offset, multi = this.p.length > 1, rows = [`frequency_Hz,${multi ? 'X,Y,Z,total' : 'level'} [${this.unit.replace(/,/g, '')}]`];
    const cols = multi ? [...this.p, this.total] : this.p, lin = this.s.scale === 'lin';
    for (let i = 0; i < this.total.length; i++) rows.push([(i * this.df).toPrecision(8), ...cols.map((p) => { const d = db(p[i]) + off; return lin ? (10 ** (d / 20)).toPrecision(6) : d.toFixed(3); })].join());
    return rows.join('\n');
  }
}
