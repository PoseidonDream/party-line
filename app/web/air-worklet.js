/* The voice's upper range, back on top of the noise filter. The speech model (GTCRN) works at phone bandwidth: it
   keeps everything up to 8 kHz and drops the rest, so a voice loses its crisp s, t and f sounds and its air. This
   adds the microphone's own sound above 7.5 kHz back, as loud as the model lets the voice through at that moment:
   while you talk it's there (the model keeps your voice), while it's only noise it's gone too (the model removes it).
     input 0: what the speech model let through
     input 1: the microphone (after the low cut), delayed to line up with the model (it's 32 ms behind)
   Measured (tests/noise.test.mjs): the range above 8 kHz comes through while talking (it was cut by about 33 dB). */
class Air extends AudioWorkletProcessor {
  constructor() {
    super();
    // A steep high-pass at 7.5 kHz: two filters make one (4th-order Butterworth)
    const f = 7500, w = (2 * Math.PI * f) / sampleRate, cos = Math.cos(w), sin = Math.sin(w);
    this.sections = [0.5412, 1.3066].map((q) => {
      const alpha = sin / (2 * q), a0 = 1 + alpha;
      return { b0: (1 + cos) / 2 / a0, b1: -(1 + cos) / a0, b2: (1 + cos) / 2 / a0, a1: (-2 * cos) / a0, a2: (1 - alpha) / a0, x1: 0, x2: 0, y1: 0, y2: 0 };
    });
    this.g = 0;   // how much of the upper range goes through (0 to 1), smoothed
  }
  hp(x) {
    for (const s of this.sections) {
      const y = s.b0 * x + s.b1 * s.x1 + s.b2 * s.x2 - s.a1 * s.y1 - s.a2 * s.y2;
      s.x2 = s.x1; s.x1 = x; s.y2 = s.y1; s.y1 = y; x = y;
    }
    return x;
  }
  process(inputs, outputs) {
    const out = outputs[0] && outputs[0][0];
    if (!out) return true;
    const clean = inputs[0] && inputs[0][0], raw = inputs[1] && inputs[1][0], n = out.length;
    if (!clean) { out.fill(0); return true; }
    if (!raw) { out.set(clean); return true; }
    let ec = 0, er = 0;
    for (let i = 0; i < n; i++) { ec += clean[i] * clean[i]; er += raw[i] * raw[i]; }
    // How much the model kept of this moment (1: all of it, a voice; near 0: it was noise)
    const keep = er > 1e-10 ? Math.min(1, Math.sqrt(ec / er)) : 0;
    const k = keep > this.g ? 0.5 : 0.12;   // opens in a few ms, closes over about 20 ms
    const from = this.g, to = from + (keep - from) * k;
    for (let i = 0; i < n; i++) out[i] = clean[i] + this.hp(raw[i]) * (from + ((to - from) * i) / n);
    this.g = to;
    return true;
  }
}
registerProcessor('pl-air', Air);
