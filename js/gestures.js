// One-finger drag, pinch, tap and double tap on an element, in CSS pixels.
// h.down(x, y) may return a handler for that drag (used to grab cursors and band edges).
export function gestures(el, h) {
  const pts = new Map();
  let grab = null, moved = false, start = null, lastTap = null;
  const pos = (e) => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const mid = () => {
    const [a, b] = [...pts.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)) };
  };

  el.addEventListener('pointerdown', (e) => {
    try { el.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    const p = pos(e);
    pts.set(e.pointerId, p);
    if (pts.size === 1) { start = p; moved = false; grab = h.down(p.x, p.y) || null; }
    else { grab = null; moved = true; }
  });
  el.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    const p = pos(e), old = pts.get(e.pointerId);
    if (pts.size === 1) {
      if (!moved && Math.hypot(p.x - start.x, p.y - start.y) < 8) return;
      if (!moved) { moved = true; pts.set(e.pointerId, p); if (!grab) return; }
      pts.set(e.pointerId, p);
      if (grab) grab(p.x, p.y); else h.pan(p.x - old.x, p.y - old.y, p.x, p.y);
    } else if (pts.size === 2) {
      const a = mid();
      pts.set(e.pointerId, p);
      const b = mid();
      h.pinch(b.d / a.d, b.x, b.y, b.x - a.x, b.y - a.y);
    }
  });
  const up = (e) => {
    if (!pts.delete(e.pointerId) || pts.size || moved || e.type === 'pointercancel') return;
    const t = performance.now();
    if (lastTap && t - lastTap.t < 320 && Math.hypot(start.x - lastTap.x, start.y - lastTap.y) < 30) {
      lastTap = null;
      h.double(start.x, start.y);
    } else {
      lastTap = { ...start, t };
      h.tap(start.x, start.y);
    }
  };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    const p = pos(e);
    h.pinch(Math.exp(-e.deltaY * 0.002), p.x, p.y, 0, 0);
  }, { passive: false });
}
