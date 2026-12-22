export const C = { bg: '#0d1014', grid: '#232a32', text: '#95a0ab', bright: '#e6e9ec', trace: '#56b4e9', hold: '#7d8894', xyz: ['#e69f00', '#56b4e9', '#cc79a7'] };
export const FONT = '11px -apple-system, system-ui, sans-serif';
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function ticks(a, b, n) {
  const raw = (b - a) / n, m = 10 ** Math.floor(Math.log10(raw)), q = raw / m;
  const step = (q <= 1 ? 1 : q <= 2 ? 2 : q <= 5 ? 5 : 10) * m, out = [];
  for (let i = Math.ceil(a / step - 1e-9); i * step <= b + step * 1e-9; i++) out.push(i * step);
  return out;
}

export function logTicks(a, b) {
  const out = [];
  for (let d = Math.floor(Math.log10(a)); 10 ** d <= b; d++) for (const m of [1, 2, 5]) {
    const v = m * 10 ** d;
    if (v >= a * 0.999 && v <= b * 1.001) out.push(v);
  }
  return out.length >= 3 ? out : ticks(a, b, 5);
}

// Compact number with n significant digits and a true minus sign.
export function num(v, n = 3) {
  if (!Number.isFinite(v)) return '–';
  const a = Math.abs(v);
  const s = a !== 0 && (a < 1e-3 || a >= 1e6) ? v.toExponential(Math.max(0, n - 2)) : String(+v.toPrecision(n));
  return s.replace(/-/g, '−');
}
export const tickHz = (f) => (f >= 1000 ? `${num(f / 1000, 4)}k` : num(f, 4));
export function hz(f, df) {
  // Digits follow the bin width; interpolated peaks earn about one more.
  const d = clamp(Math.ceil(-Math.log10(df)) + 1, 0, 3);
  return `${f.toFixed(d)} Hz`;
}
export function marker(g, x, y, label) {
  g.strokeStyle = '#fff'; g.lineWidth = 1.5;
  g.beginPath(); g.arc(x, y, 4, 0, 7); g.stroke();
  g.fillStyle = '#fff'; g.font = `600 ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'bottom';
  g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,.7)';
  g.strokeText(label, x, y - 6); g.fillText(label, x, y - 6);
}
