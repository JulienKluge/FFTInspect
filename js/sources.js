// Live inputs. `demo` replaces them by known synthetic signals (open the page with ?demo).
export const demo = new URLSearchParams(location.search).has('demo');

function explain(err, what) {
  if (err?.name === 'NotAllowedError') return new Error(`${what} access was denied. Tap Start to be asked again, or allow it in the iPhone settings for Safari.`);
  if (err?.name === 'NotFoundError') return new Error(`No ${what.toLowerCase()} found on this device.`);
  if (!navigator.mediaDevices) return new Error('Sensors need an https:// address. Open the app from its GitHub Pages link.');
  return new Error(`${what} could not start: ${err?.message || err}`);
}

export class AudioSource {
  constructor(onLost) { this.max = 32768; this.buf = new Float32Array(this.max); this.onLost = onLost; this.fs = 48000; }

  async start() {
    if (demo) return;
    // Create and resume the context first, while still inside the tap that called us.
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    const resumed = this.ctx.resume();
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: false,
      });
      // iOS can leave the first resume() pending until the microphone is live.
      await Promise.race([resumed, new Promise((ok) => setTimeout(ok, 700))]);
      if (this.ctx.state !== 'running') await Promise.race([this.ctx.resume(), new Promise((ok) => setTimeout(ok, 1500))]);
      if (this.ctx.state !== 'running') throw new Error('audio is blocked by another app or a call');
    } catch (e) { this.stop(); throw explain(e, 'Microphone'); }
    this.stream.getTracks()[0].onended = () => this.onLost('The microphone was disconnected.');
    this.ctx.onstatechange = () => { if (this.ctx && this.ctx.state !== 'running') this.onLost('Audio was interrupted.'); };
    this.fs = this.ctx.sampleRate;
    this.node = new AnalyserNode(this.ctx, { fftSize: this.max });
    const mute = new GainNode(this.ctx, { gain: 0 });
    this.input = this.ctx.createMediaStreamSource(this.stream);
    this.input.connect(this.node).connect(mute).connect(this.ctx.destination);
  }

  // Fills buf with the newest samples, oldest first.
  read(now) {
    if (demo) {
      const { buf, max, fs } = this, t0 = now / 1000;
      const sweep = 3000 + 2000 * Math.sin(t0);
      for (let i = 0; i < max; i++) {
        const t = t0 + (i - max) / fs;
        buf[i] = 0.1 * Math.sin(2 * Math.PI * 440 * t) + 0.03 * Math.sin(2 * Math.PI * 1318.5 * t)
          + 0.01 * Math.sin((2 * Math.PI * sweep * (i - max)) / fs) + 0.002 * (Math.random() - 0.5);
      }
    } else this.node.getFloatTimeDomainData(this.buf);
    return true;
  }

  stop() {
    this.stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    if (this.ctx) { this.ctx.onstatechange = null; this.ctx.close().catch(() => {}); }
    this.ctx = this.stream = this.node = null;
  }
}

export class MotionSource {
  constructor() { this.cap = 4096; this.handler = (e) => this.push(e); this.clear(); }

  clear() {
    this.n = 0; this.fs = 60; this.fresh = false;
    this.t = new Float64Array(this.cap);
    this.data = Object.fromEntries(['acc', 'accg', 'gyro'].map((k) => [k, [0, 1, 2].map(() => new Float32Array(this.cap))]));
  }

  async start() {
    this.clear();
    if (demo) { this.last = performance.now(); return; }
    if (typeof DeviceMotionEvent === 'undefined') throw new Error('This device reports no motion data.');
    if (DeviceMotionEvent.requestPermission) {
      let r;
      try { r = await DeviceMotionEvent.requestPermission(); } catch (e) { throw explain(e, 'Motion'); }
      if (r !== 'granted') throw new Error('Motion access was denied. Close the app completely, reopen it and tap Start to be asked again.');
    }
    window.addEventListener('devicemotion', this.handler);
    await new Promise((ok) => setTimeout(ok, 1000));
    if (!this.n) { this.stop(); throw new Error('This device reports no motion data.'); }
  }

  push(e) {
    if (this.paused) return;
    const a = e.acceleration, g = e.accelerationIncludingGravity, r = e.rotationRate;
    if (g?.x == null && a?.x == null) return;
    this.add(e.timeStamp || performance.now(), [a?.x, a?.y, a?.z], [g?.x, g?.y, g?.z], [r?.beta, r?.gamma, r?.alpha]);
  }

  add(t, acc, accg, gyro) {
    // A pause breaks uniform sampling, so start over.
    if (this.n && t - this.t[this.n - 1] > 250) this.clear();
    if (this.n === this.cap) { // drop the older half
      const h = this.cap / 2;
      this.t.copyWithin(0, h);
      for (const k in this.data) for (const c of this.data[k]) c.copyWithin(0, h);
      this.n = h;
    }
    const i = this.n++;
    this.t[i] = t;
    [acc, accg, gyro].forEach((v, j) => { const d = this.data[['acc', 'accg', 'gyro'][j]]; for (let c = 0; c < 3; c++) d[c][i] = v[c] || 0; });
    // Measured rate over up to about 30 s; event timestamps are too coarse for single intervals.
    const j = Math.max(0, this.n - 2048);
    if (this.n > 10) this.fs = Math.round((1e4 * (this.n - 1 - j)) / (t - this.t[j])) / 10;
    this.fresh = true;
  }

  read(now) {
    if (demo) {
      for (; this.last < now; this.last += 1000 / 60) {
        const s = this.last / 1000, w = 2 * Math.PI, q = () => 0.05 * (Math.random() - 0.5);
        const v = [1.5 * Math.sin(w * 7.3 * s) + q(), 0.8 * Math.sin(w * 14.6 * s) + q(), 0.5 * Math.sin(w * 2.1 * s) + q()];
        this.add(this.last, v, [v[0], v[1], v[2] - 9.81], v.map((x) => 20 * x));
      }
    }
    const f = this.fresh;
    this.fresh = false;
    return f;
  }

  stop() { window.removeEventListener('devicemotion', this.handler); }
}

export class CameraSource {
  constructor(video, onLost) { this.video = video; this.onLost = onLost; }

  async start(facing) {
    if (demo) { this.canvas = Object.assign(document.createElement('canvas'), { width: 1280, height: 720 }); return; }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } }, audio: false,
      });
      this.stream.getTracks()[0].onended = () => this.onLost('The camera was disconnected.');
      this.video.srcObject = this.stream;
      await this.video.play();
    } catch (e) { this.stop(); throw explain(e, 'Camera'); }
  }

  // Current image source with its size, or null when there is no new frame.
  read(now) {
    if (demo) {
      if (now - (this.t || 0) < 33) return null;
      this.t = now;
      const g = this.canvas.getContext('2d'), { width: w, height: h } = this.canvas, a = 0.5;
      g.fillStyle = '#777'; g.fillRect(0, 0, w, h);
      g.save(); g.translate(w / 2, h / 2); g.rotate(a);
      for (let x = -800; x < 800; x += 24) { g.fillStyle = '#ddd'; g.fillRect(x + ((now / 60) % 24), -800, 12, 1600); }
      g.restore();
      g.fillStyle = '#222'; g.beginPath(); g.arc(w / 2 + 120 * Math.sin(now / 900), h / 2, 130, 0, 7); g.fill();
      return { img: this.canvas, w, h };
    }
    const v = this.video;
    if (v.readyState < 2 || !v.videoWidth || v.currentTime === this.t) return null;
    this.t = v.currentTime;
    return { img: v, w: v.videoWidth, h: v.videoHeight };
  }

  stop() {
    this.stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    this.stream = null; this.t = null;
    this.video.srcObject = null;
  }
}
