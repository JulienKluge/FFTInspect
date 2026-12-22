import test from 'node:test';
import assert from 'node:assert/strict';
import { RFFT, RFFT2 } from '../js/fft.js';
import { Analyzer, bandPower, findPeaks, noteName } from '../js/dsp.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} vs ${b}`);
let seed = 1;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;

test('RFFT equals direct DFT', () => {
  const n = 64, x = Float64Array.from({ length: n }, rnd), f = new RFFT(n);
  f.forward(x);
  for (let k = 0; k <= n / 2; k++) {
    let r = 0, i = 0;
    for (let j = 0; j < n; j++) { r += x[j] * Math.cos(2 * Math.PI * k * j / n); i -= x[j] * Math.sin(2 * Math.PI * k * j / n); }
    near(f.re[k], r, 1e-10); near(f.im[k], i, 1e-10);
  }
});

test('RFFT2 equals direct DFT with origin at the image centre', () => {
  const n = 16, x = Float32Array.from({ length: n * n }, rnd), f = new RFFT2(n);
  f.forward(x);
  for (let u = 0; u <= n / 2; u++) for (let v = 0; v < n; v++) {
    let r = 0, i = 0;
    for (let y = 0; y < n; y++) for (let X = 0; X < n; X++) {
      const p = 2 * Math.PI * (u * (X - n / 2) + v * (y - n / 2)) / n;
      r += x[y * n + X] * Math.cos(p); i -= x[y * n + X] * Math.sin(p);
    }
    near(f.re[u * n + v], r, 1e-4); near(f.im[u * n + v], i, 1e-4);
  }
});

test('sine: frequency, amplitude and band power, for every window', () => {
  const fs = 48000, n = 4096, f0 = 1003.7, A = 0.3;
  const x = Float32Array.from({ length: n }, (_, i) => A * Math.sin(2 * Math.PI * f0 * i / fs));
  for (const win of ['rect', 'hann', 'bh', 'flattop']) for (const pad of [1, 4]) {
    const a = new Analyzer(n, n * pad, win), p = new Float64Array(a.bins), df = fs / a.nfft;
    a.compute(x, 0, p, false);
    const [pk] = findPeaks(p, 1, p.length, 1, 6);
    near(pk.bin * df, f0, win === 'rect' || win === 'flattop' ? 3 : 0.6, win);
    near(pk.db, 20 * Math.log10(A), win === 'rect' ? 2 : 0.3, win);
    near(bandPower(p, df, a.psdFactor(fs), 0, fs / 2), A * A / 2, 0.002 * A * A, win);
  }
});

test('Parseval including DC, and band additivity', () => {
  const n = 1024, fs = 60, x = Float64Array.from({ length: n }, () => rnd() + 2);
  const a = new Analyzer(n, n, 'rect'), p = new Float64Array(a.bins);
  a.compute(x, 0, p, false);
  const k = a.psdFactor(fs), df = fs / n, tot = bandPower(p, df, k, 0, 30);
  near(tot, x.reduce((s, v) => s + v * v, 0) / n, 1e-9);
  near(bandPower(p, df, k, 0, 7.123) + bandPower(p, df, k, 7.123, 30), tot, 1e-9);
});

test('note names', () => {
  assert.equal(noteName(440), 'A4 +0¢');
  assert.equal(noteName(261.63), 'C4 +0¢');
});
