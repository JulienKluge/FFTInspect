// Radix-2 FFTs on typed arrays. Sign convention: X[k] = sum x[n] exp(-2*pi*i*k*n/N).

export class FFT {
  constructor(n) {
    if (n < 2 || n & (n - 1)) throw new Error('FFT size must be a power of two');
    this.n = n;
    this.cos = new Float64Array(n / 2);
    this.sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / n);
      this.sin[i] = Math.sin((2 * Math.PI * i) / n);
    }
    const bits = Math.log2(n);
    this.rev = new Uint32Array(n);
    for (let i = 1; i < n; i++) this.rev[i] = (this.rev[i >> 1] >> 1) | ((i & 1) << (bits - 1));
  }

  // In-place transform of n complex values starting at offset o.
  transform(re, im, o = 0) {
    const { n, rev, cos, sin } = this;
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) {
        const a = o + i, b = o + j;
        const tr = re[a]; re[a] = re[b]; re[b] = tr;
        const ti = im[a]; im[a] = im[b]; im[b] = ti;
      }
    }
    for (let a = o; a < o + n; a += 2) { // first stage has trivial twiddles
      const b = a + 1, xr = re[b], xi = im[b];
      re[b] = re[a] - xr; im[b] = im[a] - xi;
      re[a] += xr; im[a] += xi;
    }
    for (let half = 2; half < n; half <<= 1) {
      const step = n / (half << 1);
      for (let s = o; s < o + n; s += half << 1) {
        for (let k = 0, t = 0; k < half; k++, t += step) {
          const a = s + k, b = a + half;
          const c = cos[t], d = sin[t], br = re[b], bi = im[b];
          const xr = br * c + bi * d, xi = bi * c - br * d;
          const ar = re[a], ai = im[a];
          re[b] = ar - xr; im[b] = ai - xi;
          re[a] = ar + xr; im[a] = ai + xi;
        }
      }
    }
  }
}

// Real FFT of length n through a complex FFT of length n/2. Output: bins 0..n/2.
export class RFFT {
  constructor(n) {
    this.n = n;
    this.h = n / 2;
    this.fft = new FFT(this.h);
    this.zr = new Float64Array(this.h);
    this.zi = new Float64Array(this.h);
    this.re = new Float64Array(this.h + 1);
    this.im = new Float64Array(this.h + 1);
    this.c = new Float64Array(this.h + 1);
    this.s = new Float64Array(this.h + 1);
    for (let k = 0; k <= this.h; k++) {
      this.c[k] = Math.cos((2 * Math.PI * k) / n);
      this.s[k] = Math.sin((2 * Math.PI * k) / n);
    }
  }

  forward(x) {
    const { h, zr, zi, re, im, c, s } = this;
    for (let i = 0; i < h; i++) { zr[i] = x[2 * i]; zi[i] = x[2 * i + 1]; }
    this.fft.transform(zr, zi);
    for (let k = 0; k <= h; k++) {
      const a = k === h ? 0 : k, b = k === 0 ? 0 : h - k;
      const er = (zr[a] + zr[b]) / 2, ei = (zi[a] - zi[b]) / 2;
      const or = (zi[a] + zi[b]) / 2, oi = (zr[b] - zr[a]) / 2;
      re[k] = er + or * c[k] + oi * s[k];
      im[k] = ei + oi * c[k] - or * s[k];
    }
  }
}

// 2D real FFT of an n x n image. Because the input is real only u = 0..n/2 is kept.
// Output layout: re[u * n + v], with u horizontal and v vertical frequency (v wraps).
// Phase is referenced to the image centre, not the top-left pixel; otherwise
// neighbouring bins alternate in sign and the phase plot is a checkerboard.
export class RFFT2 {
  constructor(n) {
    this.n = n;
    this.fft = new FFT(n);
    this.re = new Float32Array((n / 2 + 1) * n);
    this.im = new Float32Array((n / 2 + 1) * n);
    this.a = new Float64Array(n);
    this.b = new Float64Array(n);
  }

  forward(img) {
    const { n, fft, re, im, a, b } = this, h = n / 2;
    for (let y = 0; y < n; y += 2) { // two real rows per complex FFT
      const r0 = y * n, r1 = r0 + n;
      for (let x = 0; x < n; x++) { a[x] = img[r0 + x]; b[x] = img[r1 + x]; }
      fft.transform(a, b);
      for (let u = 0; u <= h; u++) {
        const m = (n - u) & (n - 1), i = u * n + y;
        re[i] = (a[u] + a[m]) / 2; im[i] = (b[u] - b[m]) / 2;
        re[i + 1] = (b[u] + b[m]) / 2; im[i + 1] = (a[m] - a[u]) / 2;
      }
    }
    for (let u = 0; u <= h; u++) {
      const o = u * n;
      for (let v = 0; v < n; v++) { a[v] = re[o + v]; b[v] = im[o + v]; }
      fft.transform(a, b);
      for (let v = 0; v < n; v++) {
        const s = (u + v) & 1 ? -1 : 1;
        re[o + v] = s * a[v]; im[o + v] = s * b[v];
      }
    }
  }
}
