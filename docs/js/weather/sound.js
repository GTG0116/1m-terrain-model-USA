// Rain, wind and thunder, made from filtered noise. Silent until the viewer turns sound on.
export class Sound {
  constructor() { this.on = false; }
  set(on) {
    this.on = on; if (on && !this.c) this.make(); if (!this.c) return; on ? this.c.resume() : this.c.suspend();
  }
  make() {
    const c = this.c = new AudioContext(), n = c.sampleRate * 4, b = this.buf = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0); for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    const br = this.brown = c.createBuffer(1, n, c.sampleRate), e = br.getChannelData(0); let l = 0; for (let i = 0; i < n; i++) { l = (l + .02 * d[i]) / 1.02; e[i] = l * 3.5; }
    this.out = c.createGain(); this.out.gain.value = .7; this.out.connect(c.destination);
    const loop = (buf, type, f, q) => { const s = c.createBufferSource(), k = c.createBiquadFilter(), g = c.createGain(); s.buffer = buf; s.loop = true; k.type = type; k.frequency.value = f; k.Q.value = q; g.gain.value = 0; s.connect(k).connect(g).connect(this.out); s.start(); return { k, g }; };
    this.rain = loop(b, 'bandpass', 2400, .4); this.wind = loop(br, 'bandpass', 320, .8);
  }
  update(rain, v) { if (!this.on || !this.c) return; const t = this.c.currentTime; this.rain.g.gain.setTargetAtTime(Math.min(.3, .045 * rain ** .45), t, .3); this.rain.k.frequency.setTargetAtTime(3200 - Math.min(1600, rain * 22), t, .5); this.wind.g.gain.setTargetAtTime(Math.min(1, (v / 26) ** 2), t, .25); this.wind.k.frequency.setTargetAtTime(150 + v * 16, t, .25); }
  /** Close thunder cracks; far thunder has lost its high notes and rolls on, because sound from the top of the channel arrives later. */
  thunder(d, wait) {
    if (!this.on || !this.c) return; const c = this.c, t = c.currentTime + wait, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), len = 1.6 + Math.min(9, d / 900), a = Math.min(1.6, 700 / (d + 350)); s.buffer = this.brown; s.loop = true; f.type = 'lowpass'; f.frequency.setValueAtTime(Math.max(90, 5200 * Math.exp(-d / 1300)), t); f.frequency.exponentialRampToValueAtTime(70, t + len);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(a, t + .02 + d / 24000); for (let q = .3; q < len; q += .25 + Math.random() * .5) g.gain.linearRampToValueAtTime(a * (.25 + Math.random() * .75) * (1 - q / len) ** 1.3, t + q); g.gain.linearRampToValueAtTime(0, t + len); s.connect(f).connect(g).connect(this.out); s.start(t, Math.random() * 3); s.stop(t + len + .1);
  }
  dispose() { this.c?.close(); this.c = null; this.on = false; }
}
