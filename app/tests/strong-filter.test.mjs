/* The strong noise filter (Settings → Voice → Strong): DeepFilterNet 3, built from the official source (app/dfn-build).
   Its files are fetched only by people who choose it; it runs in an audio engine of its own; measured in the app's
   own chain it removes music between sentences and keeps the voice. On a device too slow for it the standard filter
   takes over by itself (and Settings says so), and where its files can't load the standard one simply runs. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, launchBrowser, signUp, joinVoice, until } from './lib.mjs';

const VOICE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'voice.wav');

export default async function (ok) {
  const srv = await startServer();
  const browser = await launchBrowser({ micFile: VOICE });
  try {
    const a = await signUp(browser, srv.url, 'Deniz');
    const b = await signUp(browser, srv.url, 'Bora');
    const fetched = []; a.on('request', (r) => { if (/\/dfn\//.test(r.url())) fetched.push(r.url()); });
    const diag = (p) => p.evaluate(async () => (await import('/js/voice.js')).diagnostics());
    for (const p of [a, b]) await joinVoice(p);
    await until(a, async () => (await (await import('/js/voice.js')).diagnostics()).filter === 'speech', null, { timeout: 15000 });
    ok('the standard filter is the default, and nobody downloads the strong one’s files', (await diag(a)).noiseModel === 'standard' && fetched.length === 0);

    // Choosing Strong
    await a.click('#setBtn'); await a.click('#settings [data-settab="voice"]');
    ok('Settings → Voice offers Standard and Strong under the noise filter', await a.isChecked('input[name="noiseModel"][value="standard"]') && await a.isVisible('input[name="noiseModel"][value="strong"]'));
    await a.check('input[name="noiseModel"][value="strong"]');
    await until(a, async () => (await (await import('/js/voice.js')).diagnostics()).filter === 'strong', null, { timeout: 30000 });
    const d1 = await diag(a);
    ok(`choosing Strong runs it (${d1.filter}), still in voice and sending`, d1.filter === 'strong' && d1.filterRunning && !!d1.inVoice && !!(d1.send && d1.send.live));
    ok(`…its files come from this server (${fetched.length})`, fetched.length >= 2 && fetched.every((u) => u.startsWith(srv.url)));
    await a.waitForSelector('#noiseState:not([hidden])');
    ok('…and Settings says it’s running', (await a.textContent('#noiseState')).includes('strong filter'));
    await a.keyboard.press('Escape');
    // Bora still hears Deniz
    await until(b, async () => { const { V } = await import('/js/voice.js'); const p = [...V.peers.values()][0]; return !!(p && p.analyser); }, null, { timeout: 10000 });
    const heard = await b.evaluate(async () => { const { V } = await import('/js/voice.js'); const { level } = await import('/js/util.js'); const p = [...V.peers.values()][0]; let best = 0; for (let i = 0; i < 40; i++) { best = Math.max(best, level(p.analyser)); await new Promise((r) => setTimeout(r, 100)); } return best; });
    ok(`…and friends hear the voice through it (level ${heard.toFixed(2)})`, heard > 0.02);
    // Your mic volume still works at once (the strong filter's chain runs in an audio engine of its own, on its own clock)
    const vol = await a.evaluate(async () => { const { V, setInputVol } = await import('/js/voice.js'); const was = V.fx.gain.gain.value; setInputVol(0.5); await new Promise((r) => setTimeout(r, 400)); const now = V.fx.gain.gain.value; setInputVol(was); return { was, now }; });
    ok(`…and Your mic volume works with it (${Math.round(vol.was * 100)}% → ${Math.round(vol.now * 100)}%)`, Math.abs(vol.now - 0.5) < 0.05);

    // Measured on the app's chain (low cut → strong filter → gate), offline: voice over music
    const r = await a.evaluate(async (b64) => {
      const sr = 48000, probe = new AudioContext({ sampleRate: sr });
      const v = (await probe.decodeAudioData(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer)).getChannelData(0), n = v.length; await probe.close();
      const t = (i) => i / sr, music = new Float32Array(n), chords = [[261.6, 329.6, 392.0], [220.0, 261.6, 329.6], [174.6, 220.0, 261.6], [196.0, 246.9, 293.7]], mel = [392, 440, 523, 494, 440, 392, 349, 392]; let ph = 0;
      for (let i = 0; i < n; i++) { const c = chords[Math.floor(t(i) / 2) % 4]; let s = 0; for (const f of c) for (let h = 1; h <= 6; h++) s += Math.sin(2 * Math.PI * f * h * t(i)) / h * 0.06; s += 0.12 * Math.sin(Math.PI * c[0] * t(i));
        const k = Math.floor(t(i) * 2), tt = t(i) - k / 2, f = mel[k % 8] * (1 + 0.012 * Math.sin(2 * Math.PI * 5.5 * tt)); ph += 2 * Math.PI * f / sr; const en = Math.min(1, tt / 0.03) * Math.exp(-tt * 1.2);
        for (let h = 1; h <= 7; h++) s += 0.1 * en * Math.sin(ph * h) * 0.6 ** h; const kick = t(i) % 0.5; if (kick < 0.15) s += 0.3 * Math.exp(-kick / 0.04) * Math.sin(2 * Math.PI * 60 * kick); music[i] = s; }
      const rms = (x, m) => { let s = 0, c = 0; for (let i = 0; i < x.length; i++) if (m(i)) { s += x[i] * x[i]; c++; } return Math.sqrt(s / Math.max(1, c)); };
      const talk = new Uint8Array(n); for (let i = 0; i < n; i++) if (Math.abs(v[i]) > 0.01) for (let j = Math.max(0, i - 2400); j < Math.min(n, i + 2400); j++) talk[j] = 1;
      const g = rms(v, (i) => talk[i]) / rms(music, () => true) / 2, m = new Float32Array(n); for (let i = 0; i < n; i++) m[i] = v[i] + music[i] * g;
      const V = await import('/js/voice.js');
      const module = await WebAssembly.compileStreaming(fetch('/dfn/df_bg.wasm')), model = await (await fetch('/dfn/model.tar.gz')).arrayBuffer();
      const ctx = new OfflineAudioContext(1, n + sr, sr), buf = ctx.createBuffer(1, n, sr); buf.copyToChannel(m, 0);
      await ctx.audioWorklet.addModule('/dfn-worklet.js'); await ctx.audioWorklet.addModule('/gate-worklet.js');
      const s = ctx.createBufferSource(); s.buffer = buf; let last = s; for (const f of V.lowCut(ctx)) { last.connect(f); last = f; }
      const dfn = new AudioWorkletNode(ctx, 'pl-dfn', { outputChannelCount: [1], processorOptions: { module, model, attenLim: 30 } }), gate = new AudioWorkletNode(ctx, 'pl-voice-gate', { outputChannelCount: [1] });
      last.connect(dfn); dfn.connect(gate); gate.connect(ctx.destination); s.start();
      const out = (await ctx.startRendering()).getChannelData(0);
      let best = -Infinity, lag = 0; for (let L = 0; L < 4800; L += 8) { let c = 0; for (let i = 0; i < n - 4800; i += 4) c += v[i] * out[i + L]; if (c > best) { best = c; lag = L; } }
      const y = out.subarray(lag, lag + n), db = (x) => 20 * Math.log10(x + 1e-9);
      return { musicDrop: db(rms(y, (i) => !talk[i])) - db(rms(m, (i) => !talk[i])), voiceKept: db(rms(y, (i) => talk[i])) - db(rms(v, (i) => talk[i])), lagMs: lag / 48 };
    }, fs.readFileSync(VOICE).toString('base64'));
    ok(`music between sentences drops by more than 35 dB (${r.musicDrop.toFixed(1)} dB)`, r.musicDrop < -35);
    // (This clip is a muffled, bass-heavy recording, and the strong model takes it for partly noise: about 6 dB off it.
    // A natural full-range recording loses under 1 dB, with or without music, measured while building this; that
    // recording isn't included here because of its licence.)
    ok(`…while the voice comes through (${r.voiceKept.toFixed(1)} dB, delay ${r.lagMs.toFixed(0)} ms)`, r.voiceKept > -8 && r.lagMs < 80);

    // A device too slow for it: the standard filter takes over by itself, and Settings says so
    await a.evaluate(() => localStorage.setItem('pl:test-strong-budget', '0.0001'));   // (test only: any frame counts as too slow)
    await a.click('#voiceList .chan:has-text("Lobby")').catch(() => {});
    await a.evaluate(async () => { const V = await import('/js/voice.js'); await V.setNoiseModel('strong'); });
    await until(a, async () => { const d = await (await import('/js/voice.js')).diagnostics(); return d.filter === 'speech' && d.strongTooSlow; }, null, { timeout: 30000 });
    ok('on a device too slow for it, the standard filter takes over by itself', true);
    await a.click('#setBtn'); await a.click('#settings [data-settab="voice"]');
    await a.waitForSelector('#noiseState:not([hidden])');
    ok('…Settings says so (and Strong stays chosen)', (await a.textContent('#noiseState')).includes('too slow') && await a.isChecked('input[name="noiseModel"][value="strong"]'));
    await a.evaluate(() => localStorage.removeItem('pl:test-strong-budget'));
    await a.check('input[name="noiseModel"][value="standard"]'); await a.check('input[name="noiseModel"][value="strong"]');
    await until(a, async () => (await (await import('/js/voice.js')).diagnostics()).filter === 'strong', null, { timeout: 30000 });
    ok('…and choosing Strong again gives it another try', !(await diag(a)).strongTooSlow);
    await a.keyboard.press('Escape');

    // Each time the microphone is set up again (another device, a voice effect...) the filter is replaced; a filter's
    // state (about 10 MB) is kept for the next one, so it doesn't add up
    for (const fx of ['robot', 'none', 'deep', 'none']) {
      await a.evaluate(async (k) => { const V = await import('/js/voice.js'); await V.setVoiceFx(k); }, fx);
      await until(a, async () => (await (await import('/js/voice.js')).diagnostics()).filter === 'strong', null, { timeout: 15000 });
    }
    await a.evaluate(async () => { const V = await import('/js/voice.js'); await V.setNoiseModel('strong'); });
    await a.waitForTimeout(1500);
    const states = (await diag(a)).strongStates;
    ok(`replacing the filter again and again doesn’t use more memory each time (${states} filter states for 6 replacements)`, states >= 1 && states <= 2);

    // Where its files can't load: the standard filter simply runs
    const c = await signUp(browser, srv.url, 'Mert');
    await c.route('**/dfn/**', (route) => route.abort());
    await c.evaluate(() => { const s = JSON.parse(localStorage.getItem('pl:settings') || '{}'); s.noiseModel = 'strong'; localStorage.setItem('pl:settings', JSON.stringify(s)); });
    await c.reload(); await c.waitForSelector('#room:not([hidden])');
    await joinVoice(c);
    await until(c, async () => (await (await import('/js/voice.js')).diagnostics()).filter === 'speech', null, { timeout: 15000 });
    ok('where the strong filter’s files can’t load, the standard filter runs', true);
    const cantStart = async () => { await c.click('#setBtn'); await c.click('#settings [data-settab="voice"]'); await c.waitForSelector('#noiseState:not([hidden])'); const said = await c.textContent('#noiseState'); await c.keyboard.press('Escape'); return said; };
    ok('…and Settings says why', (await cantStart()).includes('couldn’t start'));
    // A broken download: the filter can't start, and the standard one takes over by itself
    await c.unroute('**/dfn/**');
    await c.route('**/dfn/model.tar.gz', (route) => route.fulfill({ status: 200, contentType: 'application/gzip', body: Buffer.from('not a model') }));
    await c.evaluate(async () => { const V = await import('/js/voice.js'); await V.setNoiseModel('strong'); });
    const broken = await until(c, async () => { const d = await (await import('/js/voice.js')).diagnostics(); return d.filter === 'speech' && d.strongProblem === 'failed' && d; }, null, { timeout: 30000 }).catch(() => null);
    ok('where the strong filter can’t start (a broken download), the standard filter takes over', !!broken && broken.filterRunning);
    ok('…and Settings says why', (await cantStart()).includes('couldn’t start'));

    const errs = [...a.errors, ...b.errors, ...c.errors];
    ok(`no JavaScript errors${errs.length ? ': ' + errs.join(' | ') : ''}`, !errs.length);
  } finally { await browser.close(); await srv.stop(); }
}
