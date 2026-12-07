/* The strong noise filter: DeepFilterNet 3 (app/web/dfn, built from the official source; see app/dfn-build). It cleans
   the voice's full range and removes more music, keyboard and fan noise than the standard filter, but needs more of
   the computer. It runs in an audio engine of its own (voice.js), so its work never holds up what you hear.
     processorOptions: module (the compiled WebAssembly), model (the model file's bytes), attenLim (dB), budgetMs
   It works in 10 ms frames; sound comes in and goes out 128 samples at a time, through two small rings. It watches
   how long each frame takes: when it's too slow for this device for a few seconds in a row, it says so and the app
   switches back to the standard filter. Messages it sends: ready, failed, slow. */
import { initSync, df_create, df_get_frame_length, df_process_frame, df_set_atten_lim } from './dfn/df.js';

// A filter's state (about 10 MB) is kept for the next one when it's removed: the filter is replaced each time the
// microphone is set up again (another device, a voice effect...), and the program can't free one.
const spare = [];
let made = 0;

class Dfn extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const o = options.processorOptions || {};
    this.budget = o.budgetMs || 7;   // ms per 10 ms frame, on average, before it counts as too slow
    this.st = 0;
    try {
      initSync(o.module);
      const lim = o.attenLim ?? 30;
      this.st = spare.pop() || 0;
      if (this.st) df_set_atten_lim(this.st, lim); else { this.st = df_create(new Uint8Array(o.model), lim); made++; }
      this.hop = df_get_frame_length(this.st);
    } catch (e) {
      this.port.postMessage({ type: 'failed', error: String((e && e.message) || e) });
      this.st = 0; this.hop = 480;
    }
    const size = this.hop * 8;
    this.inBuf = new Float32Array(size); this.inW = 0; this.inR = 0;
    this.outBuf = new Float32Array(size); this.outW = 0; this.outR = 0;
    this.frame = new Float32Array(this.hop);
    this.spent = 0; this.frames = 0; this.slowRuns = 0; this.gone = false;
    this.port.onmessage = (e) => { if (e.data === 'destroy' && !this.gone) { this.gone = true; if (this.st) spare.push(this.st); this.st = 0; } };
    if (this.st) this.port.postMessage({ type: 'ready', frame: this.hop, states: made });
  }
  avail(w, r) { const n = this.inBuf.length; return (w - r + n) % n; }
  process(inputs, outputs) {
    if (this.gone) return false;
    const out = outputs[0] && outputs[0][0];
    if (!out) return true;
    const inp = inputs[0] && inputs[0][0];
    if (!inp) { out.fill(0); return true; }   // resting (muted): no sound comes in
    if (!this.st) { out.set(inp); return true; }   // couldn't start: the app switches to the standard filter
    const n = this.inBuf.length;
    for (let i = 0; i < inp.length; i++) { this.inBuf[this.inW] = inp[i]; this.inW = (this.inW + 1) % n; }
    while (this.avail(this.inW, this.inR) >= this.hop) {
      for (let i = 0; i < this.hop; i++) { this.frame[i] = this.inBuf[this.inR]; this.inR = (this.inR + 1) % n; }
      const t = Date.now(), y = df_process_frame(this.st, this.frame);
      this.spent += Date.now() - t; this.frames++;
      for (let i = 0; i < y.length; i++) { this.outBuf[this.outW] = y[i]; this.outW = (this.outW + 1) % n; }
    }
    if (this.avail(this.outW, this.outR) >= out.length) {
      for (let i = 0; i < out.length; i++) { out[i] = this.outBuf[this.outR]; this.outR = (this.outR + 1) % n; }
    } else out.fill(0);   // (only at the very start, while the first frame fills)
    // Every 2 seconds: how long a frame took on average. Too slow three times in a row: it says so.
    if (this.frames >= 200) {
      const avg = this.spent / this.frames;
      this.slowRuns = avg > this.budget ? this.slowRuns + 1 : 0;
      if (this.slowRuns === 3) this.port.postMessage({ type: 'slow', ms: avg });
      this.spent = 0; this.frames = 0;
    }
    return true;
  }
}
registerProcessor('pl-dfn', Dfn);
