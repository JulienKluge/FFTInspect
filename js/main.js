import { S, buildFields, restoreDefaults, save } from './settings.js';
import { AudioSource, CameraSource, MotionSource, demo } from './sources.js';
import { LineMode } from './line.js';
import { CameraMode } from './camera.js';
import { gestures } from './gestures.js';
import { C } from './plot.js';

const $ = (id) => document.getElementById(id);
const plot = $('plot'), g = plot.getContext('2d', { alpha: false });
const lost = (kind) => (msg) => { if (S.mode === kind) halt(msg); };
const modes = {
  audio: new LineMode('audio', new AudioSource(lost('audio'))),
  motion: new LineMode('motion', new MotionSource()),
  camera: new CameraMode(new CameraSource($('video'), lost('camera'))),
};
const TITLE = { audio: 'Audio', motion: 'Motion', camera: 'Camera' };
const INTRO = {
  audio: 'Shows the live spectrum of the microphone signal. Sound is analysed on this phone only.',
  motion: 'Shows the live spectrum of the accelerometer or gyroscope, up to about 30 Hz.',
  camera: 'Shows the live 2D Fourier transform of the camera image. Images stay on this phone.',
};
let mode = modes[S.mode], running = false, frozen = false, dirty = true, attempt = 0, lock = null, textTime = 0, filledTime = 0;

// ---- start and stop -----------------------------------------------------
function overlay(msg, button = 'Start') {
  $('overlay').hidden = msg === null;
  $('message').textContent = msg || '';
  $('start').textContent = button;
  $('start').hidden = !button;
}
async function start() {
  const id = ++attempt, m = mode;
  overlay('Starting…', '');
  try { await m.start(); } catch (e) {
    if (id === attempt) { running = false; overlay(e.message); }
    return;
  }
  if (id !== attempt) { if (m !== mode || !running) m.stop(); return; }
  running = dirty = true;
  overlay(null);
  try { lock = await navigator.wakeLock?.request('screen'); } catch { /* screen may dim, nothing else */ }
}
function halt(msg) {
  attempt++;
  running = false;
  mode.stop();
  lock?.release?.().catch(() => {});
  lock = null;
  if (msg !== undefined) overlay(msg);
}
function setFrozen(on) {
  frozen = on; dirty = true;
  mode.freeze(on);
  $('freeze').setAttribute('aria-pressed', on);
  $('freeze').textContent = on ? 'Resume' : 'Freeze';
}
function select(name, auto) {
  if (running || attempt) halt();
  setFrozen(false);
  S.mode = name; save();
  mode = modes[name];
  mode.restart();
  for (const b of $('tabs').children) b.setAttribute('aria-current', b.dataset.mode === name);
  $('band').textContent = mode.bandLabel;
  $('band').setAttribute('aria-pressed', !!(name === 'camera' ? mode.radial : mode.band));
  $('info').textContent = TITLE[name];
  $('readout').textContent = '';
  if (!$('sheet').hidden) openSheet();
  dirty = true;
  if (auto) start(); else overlay(INTRO[name]);
}

// ---- drawing ------------------------------------------------------------
function resize() {
  const d = Math.min(3, window.devicePixelRatio || 1), r = plot.getBoundingClientRect();
  plot.width = Math.round(r.width * d); plot.height = Math.round(r.height * d);
  g.dpr = d; dirty = true;
  if (running) paint(performance.now()); // resizing clears the canvas; avoid a blank frame
}
function paint(now) {
  const d = g.dpr;
  g.setTransform(d, 0, 0, d, 0, 0);
  g.fillStyle = C.bg; g.fillRect(0, 0, plot.width / d, plot.height / d);
  mode.draw(g, plot.width / d, plot.height / d, now);
}
function text() {
  $('info').textContent = mode.info() || TITLE[S.mode];
  const items = mode.readout(), box = $('readout'), camera = S.mode === 'camera';
  const float = camera && S.camera.view !== 'both' && innerHeight > innerWidth;
  box.classList.toggle('float', float);
  box.classList.toggle('above', float && mode.radial);
  box.classList.toggle('collapse', camera);
  // Where the row takes up space, let it outlive brief gaps so the plots don't jump.
  if (items.length) filledTime = performance.now();
  else if (camera && !float && !dirty && box.childElementCount && performance.now() - filledTime < 3000) return;
  box.replaceChildren(...(items.length || camera ? items : [['', 'Tap the plot for a cursor. Pinch to zoom, double-tap to reset.', 'hint']]).map(([k, t, main]) => {
    const e = document.createElement('span'), b = document.createElement('b');
    if (main) e.className = main === 'hint' ? 'hint' : 'main';
    b.textContent = k === '' ? '' : `${k} `;
    e.append(b, t);
    return e;
  }));
}
function loop(now) {
  requestAnimationFrame(loop);
  if (!running) return;
  const fresh = mode.update(now, !frozen);
  if (fresh || dirty) paint(now);
  if (dirty || now - textTime > 160) { textTime = now; text(); }
  dirty = false;
}

// ---- controls -----------------------------------------------------------
$('tabs').onclick = (e) => { const m = e.target.dataset.mode; if (m && !(m === S.mode && running)) select(m, true); };
$('start').onclick = start;
$('freeze').onclick = () => running && setFrozen(!frozen);
$('band').onclick = () => { if (running) { $('band').setAttribute('aria-pressed', mode.toggleBand()); dirty = true; } };
$('reset').onclick = () => { mode.reset(); if (frozen) setFrozen(false); dirty = true; };
$('open').onclick = () => { if ($('sheet').hidden) openSheet(); else $('sheet').hidden = true; };
$('close').onclick = () => { $('sheet').hidden = true; };

function openSheet() {
  $('sheettitle').textContent = `${TITLE[S.mode]} settings`;
  buildFields($('fields'), S.mode, (key) => {
    mode.changed(key); dirty = true;
    if (key === 'facing' && running) { halt(); start(); }
  });
  const a = document.createElement('div');
  a.className = 'actions';
  for (const [label, fn] of [
    ['Save image', () => plot.toBlob((b) => share(b, 'png'), 'image/png')],
    ['Save CSV', () => { const t = mode.csv(); if (t) share(new Blob([t], { type: 'text/csv' }), 'csv'); }],
    ['Restore defaults', () => { restoreDefaults(S.mode); mode.restart(); mode.reset(); openSheet(); dirty = true; }],
  ]) {
    const b = document.createElement('button');
    b.textContent = label; b.onclick = fn;
    a.append(b);
  }
  $('fields').append(a);
  $('sheet').hidden = false;
}
async function share(blob, ext) {
  if (!blob) return;
  const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
  const file = new File([blob], `fftinspect-${S.mode}-${stamp}.${ext}`, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: file.name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

const touch = (name) => (...a) => { if (!running) return null; dirty = true; return mode[name](...a); };
gestures(plot, {
  down: (x, y) => { const f = touch('down')(x, y); return f && ((...a) => { f(...a); dirty = true; }); },
  tap: touch('tap'), double: touch('double'), pan: touch('pan'), pinch: touch('pinch'),
});
document.addEventListener('gesturestart', (e) => e.preventDefault());

// iOS cuts sensors in the background, so stop cleanly and offer to resume.
document.addEventListener('visibilitychange', () => { if (document.hidden && (running || $('start').hidden)) halt('Paused.'); });
new ResizeObserver(resize).observe($('stage'));
if ('serviceWorker' in navigator && window.isSecureContext && !demo) navigator.serviceWorker.register('sw.js').catch(() => {});

resize();
select(S.mode, false);
requestAnimationFrame(loop);
