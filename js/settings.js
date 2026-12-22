const seq = (o) => (Array.isArray(o) ? o : Object.entries(o));
const MAPS = { gray: 'Grayscale', viridis: 'Viridis', magma: 'Magma', inferno: 'Inferno', plasma: 'Plasma', cividis: 'Cividis' };
const WINDOWS = { hann: 'Hann', bh: 'Blackman-Harris', flattop: 'Flat top (amplitude)', rect: 'Rectangular' };
// A list, because JS sorts integer-like object keys first.
const AVG = [['0', 'Off'], ['0.1', '0.1 s'], ['0.3', '0.3 s'], ['1', '1 s'], ['3', '3 s'], ['inf', 'Cumulative']];
const sizes = (...a) => Object.fromEntries(a.map((n) => [n, String(n)]));

const sel = (key, label, options, def, show) => ({ type: 'select', key, label, options: seq(options), def: String(def), show });
const chk = (key, label, def, show) => ({ type: 'check', key, label, def, show });
const rng = (key, label, min, max, step, unit, def, show) => ({ type: 'range', key, label, min, max, step, unit, def, show });

const isDb = (s) => s.scale === 'db';
const line = (o) => [
  sel('size', 'Samples per FFT', o.sizes, o.size),
  sel('window', 'Window', WINDOWS, 'hann'),
  sel('pad', 'Zero padding', { 1: 'None', 2: '2×', 4: '4×' }, 2),
  sel('quantity', 'Quantity', { amp: 'Amplitude', psd: 'Spectral density' }, 'amp'),
  sel('scale', 'Vertical scale', { db: 'dB', lin: 'Linear' }, o.scale),
  sel('axis', 'Frequency axis', { log: 'Logarithmic', lin: 'Linear' }, o.axis),
  chk('auto', 'Auto level', o.auto),
  rng('top', 'Top level', -80, 60, 5, 'dB', 0, (s) => isDb(s) && !s.auto),
  rng('range', 'Dynamic range', 20, 140, 5, 'dB', o.range),
  sel('avg', 'Averaging', AVG, o.avg),
  chk('hold', 'Peak hold', false),
  sel('peaks', 'Peaks', { 0: 'Off', 1: '1', 3: '3', 5: '5', 10: '10' }, o.peaks),
  rng('prom', 'Peak prominence', 3, 40, 1, 'dB', 12, (s) => s.peaks !== '0'),
  chk('mean', 'Remove mean', true),
  chk('trace', 'Show waveform', o.trace),
  chk('spectrum', 'Show spectrum', true),
  chk('waterfall', 'Show spectrogram', o.waterfall),
  sel('span', 'Spectrogram length', { 5: '5 s', 10: '10 s', 30: '30 s', 60: '60 s' }, o.span, (s) => s.waterfall),
  sel('map', 'Colours', MAPS, 'viridis', (s) => s.waterfall),
];

export const SCHEMA = {
  audio: line({ sizes: sizes(1024, 2048, 4096, 8192, 16384, 32768), size: 8192, scale: 'db', axis: 'log', auto: false, range: 110, avg: 0.1, peaks: 5, trace: false, waterfall: true, span: 10 }),
  motion: [
    sel('sensor', 'Sensor', { acc: 'Acceleration', accg: 'Acceleration + gravity', gyro: 'Gyroscope' }, 'acc'),
    sel('channel', 'Channel', { xyz: 'X, Y, Z', x: 'X', y: 'Y', z: 'Z', mag: 'Vector length' }, 'xyz'),
    ...line({ sizes: sizes(64, 128, 256, 512, 1024, 2048), size: 256, scale: 'lin', axis: 'lin', auto: true, range: 60, avg: 0, peaks: 3, trace: true, waterfall: false, span: 30 }),
  ],
  camera: [
    sel('view', 'View', { mag: 'Magnitude', combo: 'Magnitude × phase colour', both: 'Magnitude + phase' }, 'mag'),
    sel('map', 'Magnitude colours', MAPS, 'gray', (s) => s.view !== 'combo'),
    sel('phase', 'Phase colours', { hsv: 'HSV wheel', twilight: 'Twilight' }, 'hsv', (s) => s.view !== 'mag'),
    sel('scale', 'Magnitude scale', { db: 'dB', lin: 'Linear' }, 'db'),
    chk('auto', 'Auto level', true),
    rng('top', 'Top level', -100, 0, 5, 'dB', -20, (s) => !s.auto),
    rng('range', 'Dynamic range', 20, 120, 5, 'dB', 60, isDb),
    sel('size', 'FFT size', { 128: '128²', 256: '256²', 512: '512²', 1024: '1024² (slower)' }, 512),
    sel('crop', 'Sampling', { full: 'Whole frame, scaled', native: 'Centre, 1:1 pixels' }, 'full'),
    sel('window', 'Window', { hann: 'Hann', bh: 'Blackman-Harris', rect: 'None (edge cross)' }, 'hann'),
    sel('avg', 'Averaging (magnitude)', AVG, 0),
    sel('peaks', 'Peaks', { 0: 'Off', 1: '1', 3: '3', 5: '5', 10: '10' }, 3),
    rng('prom', 'Peak over ring mean', 12, 40, 1, 'dB', 16, (s) => s.peaks !== '0'),
    chk('mean', 'Remove mean', true),
    chk('linear', 'Linearise sRGB', false),
    chk('image', 'Show camera image', true),
    sel('facing', 'Camera', { environment: 'Back', user: 'Front' }, 'environment'),
  ],
};

const KEY = 'fftinspect-v1';
let stored = {};
try { stored = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* private mode or damaged data */ }

export const S = { mode: SCHEMA[stored.mode] ? stored.mode : 'audio' };
for (const m of Object.keys(SCHEMA)) {
  S[m] = {};
  for (const f of SCHEMA[m]) {
    const v = stored[m]?.[f.key];
    const ok = typeof v === typeof f.def && (f.type !== 'select' || f.options.some(([k]) => k === v));
    S[m][f.key] = ok ? v : f.def;
  }
}
export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { /* settings just won't persist */ }
}
export function restoreDefaults(mode) {
  for (const f of SCHEMA[mode]) S[mode][f.key] = f.def;
  save();
}

export function buildFields(root, mode, onChange) {
  root.textContent = '';
  const s = S[mode], rows = [];
  const refresh = () => rows.forEach(([row, f]) => { row.hidden = f.show ? !f.show(s) : false; });
  const set = (key, v) => { s[key] = v; save(); refresh(); onChange(key); };
  for (const f of SCHEMA[mode]) {
    const row = document.createElement('label');
    row.className = 'field';
    row.append(f.label);
    if (f.type === 'select') {
      const e = document.createElement('select');
      for (const [k, t] of f.options) e.add(new Option(t, k, false, k === s[f.key]));
      e.onchange = () => set(f.key, e.value);
      row.append(e);
    } else if (f.type === 'check') {
      const e = document.createElement('input');
      e.type = 'checkbox'; e.checked = s[f.key];
      e.onchange = () => set(f.key, e.checked);
      row.append(e);
    } else {
      const e = document.createElement('input'), o = document.createElement('output');
      Object.assign(e, { type: 'range', min: f.min, max: f.max, step: f.step });
      e.value = s[f.key];
      const text = () => { o.textContent = `${e.value.replace('-', '−')} ${f.unit}`; };
      e.oninput = () => { text(); set(f.key, +e.value); };
      text();
      row.append(e, o);
    }
    root.append(row);
    rows.push([row, f]);
  }
  refresh();
}
