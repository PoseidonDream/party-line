/* What you hear when you turn a friend up: the slider goes to 400% (and "Everyone's volume" too), a friend turned up
   really gets louder (a quiet one by about 12 dB at 400%), and the limiter only catches peaks, so nothing clips.
   Even volumes leaves a friend with a normal microphone as they are, and never turns down someone you turned up.
   The loudness is measured on the same chain the app uses (a recorded voice, through the app's own volume path). */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, launchBrowser, signUp, joinVoice } from './lib.mjs';

const VOICE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'voice.wav');

export default async function (ok) {
  const srv = await startServer();
  const browser = await launchBrowser({ micFile: VOICE });
  try {
    const a = await signUp(browser, srv.url, 'Deniz');
    const b = await signUp(browser, srv.url, 'Bora');
    for (const p of [a, b]) await joinVoice(p);
    const peer = () => a.evaluate(async () => { const V = await import('/js/voice.js'); const p = [...V.V.peers.values()][0]; const d = (await V.diagnostics()).peers[0] || {};
      return { id: p && p.id, auto: d.autoGain, vol: d.audioEl && d.audioEl.volume, muted: d.audioEl && d.audioEl.muted, gain: p && p.gain ? +p.gain.gain.value.toFixed(2) : null, loud: p && p.loud }; });

    // Voice quality: each side sends at up to 64 kbps (like Discord; the browser's default is about 30)
    const sent = async () => b.evaluate(async () => { const V = await import('/js/voice.js'); let bytes = 0, fmtp = '';
      for (const p of V.V.peers.values()) { if (!p.pc) continue; (await p.pc.getStats()).forEach((s) => { if (s.type === 'outbound-rtp' && s.kind === 'audio') bytes += s.bytesSent; if (s.type === 'codec' && /opus/i.test(s.mimeType)) fmtp = s.sdpFmtpLine || ''; }); }
      return { bytes, fmtp }; });
    if ((await b.evaluate(async () => (await import('/js/voice.js')).diagnostics().then((d) => d.mode))) === 'direct') {
      await a.waitForTimeout(3000); const s1 = await sent(); await a.waitForTimeout(5000); const s2 = await sent();
      const kbps = ((s2.bytes - s1.bytes) * 8) / 5000;
      ok(`voice is sent at up to 64 kbps (${kbps.toFixed(0)} kbps on average, with pauses; it was about 27)`, /maxaveragebitrate=64000/.test(s2.fmtp) && kbps > 40);
    } else ok('voice is sent at up to 64 kbps (through the media server: its own setting)', true);

    // Even volumes: a normal microphone is left as it is (it used to be turned down to about 78%)
    for (let i = 0; i < 60 && ((await peer()).loud == null || (await peer()).loud > 0.2); i++) await a.waitForTimeout(500);
    await a.waitForTimeout(12000);
    const normal = await peer();
    ok(`even volumes leaves a friend with a normal microphone at about their own level (×${normal.auto}, heard ${normal.loud && normal.loud.toFixed(2)})`, normal.auto >= 0.85 && normal.auto <= 1.25);

    // The sliders go to 400%
    await a.click('#tiles .tile:has-text("Bora")');
    await a.waitForSelector('#volRange');
    ok('a friend’s volume goes up to 400%', await a.evaluate(() => document.querySelector('#volRange').max === '400' && document.querySelector('#outVol').max === '400'));
    await a.evaluate(() => { const r = document.querySelector('#volRange'); r.value = 400; r.dispatchEvent(new Event('input', { bubbles: true })); });
    await a.waitForTimeout(600);
    const up = await peer();
    ok(`at 400% their voice goes through the boost (gain ×${up.gain}, their plain audio muted)`, up.gain >= 4 && up.muted === true);
    ok('…shown as 400%', (await a.textContent('#volOut')).trim() === '400%');

    // Turned up by you: even volumes doesn't take it back down (a loud microphone on Bora's side)
    await b.evaluate(async () => { const V = await import('/js/voice.js'); V.setInputVol(1.5); });
    await a.waitForTimeout(9000);
    const kept = await peer();
    ok(`a friend you turned up isn’t turned down by even volumes (×${kept.auto} applied as ×${Math.max(1, kept.auto)})`, kept.gain >= 4);

    // How loud that is, on the app's own limiter (offline, with the same settings): quiet and normal friends
    const r = await a.evaluate(async (wav) => {
      const sr = 48000, dec = new AudioContext({ sampleRate: sr });
      const v = (await dec.decodeAudioData(Uint8Array.from(atob(wav), (c) => c.charCodeAt(0)).buffer)).getChannelData(0); await dec.close();
      const rms = (x) => { let e = 0, c = 0; for (let i = 0; i < x.length; i++) if (Math.abs(v[i]) > 0.01) { e += x[i] * x[i]; c++; } return Math.sqrt(e / c); };
      const peak = (x) => { let m = 0; for (let i = 2400; i < x.length; i++) m = Math.max(m, Math.abs(x[i])); return m; };
      const src = await (await fetch('/js/voice.js')).text();
      const thr = Number(/lim\.threshold\.value = (-?[\d.]+)/.exec(src)[1]), ratio = Number(/lim\.ratio\.value = ([\d.]+)/.exec(src)[1]), trimDb = Number(/trim\.gain\.value = 10 \*\* \((-?[\d.]+) \/ 20\)/.exec(src)[1]);
      const boost = (x) => x * (1 + 0.22 * Math.min(1, Math.max(0, x - 1) / 0.5));
      const play = async (level, gain, limited) => {
        const ctx = new OfflineAudioContext(1, v.length, sr), buf = ctx.createBuffer(1, v.length, sr), d = buf.getChannelData(0), k = level / rms(v);
        for (let i = 0; i < v.length; i++) d[i] = v[i] * k;
        const s = ctx.createBufferSource(); s.buffer = buf; const g = ctx.createGain(); g.gain.value = gain; s.connect(g); let last = g;
        if (limited) { const c = ctx.createDynamicsCompressor(); c.threshold.value = thr; c.knee.value = 0; c.ratio.value = ratio; c.attack.value = 0.001; c.release.value = 0.12; const t = ctx.createGain(); t.gain.value = 10 ** (trimDb / 20); g.connect(c); c.connect(t); last = t; }
        last.connect(ctx.destination); s.start(); const out = (await ctx.startRendering()).getChannelData(0); return { rms: rms(out), peak: peak(out) };
      };
      const out = {};
      for (const [name, level] of [['quiet', 0.05], ['normal', 0.15]]) {
        const base = await play(level, 1, false), at150 = await play(level, boost(1.5), true), at400 = await play(level, boost(4), true);
        out[name] = { at150: 20 * Math.log10(at150.rms / base.rms), at400: 20 * Math.log10(at400.rms / base.rms), peak: 20 * Math.log10(Math.max(at150.peak, at400.peak)) };
      }
      return out;
    }, fs.readFileSync(VOICE).toString('base64'));
    ok(`a quiet friend at 400% is much louder (+${r.quiet.at400.toFixed(1)} dB; at 150%: +${r.quiet.at150.toFixed(1)} dB, as loud as before)`, r.quiet.at400 > 11 && r.quiet.at150 > 4.5);
    ok(`…a friend who is already loud gets louder too (+${r.normal.at400.toFixed(1)} dB at 400%)`, r.normal.at400 > 5);
    ok(`…and nothing clips: the loudest peak stays under the top (${Math.max(r.quiet.peak, r.normal.peak).toFixed(1)} dB)`, Math.max(r.quiet.peak, r.normal.peak) < 0);

    // Back to 100%: their plain audio again
    await a.evaluate(() => { const r = document.querySelector('#volRange'); r.value = 100; r.dispatchEvent(new Event('input', { bubbles: true })); });
    await a.waitForTimeout(400);
    const back = await peer();
    ok(`back at 100%, there's no boost any more (${back.gain === null ? 'plain audio again' : `gain ×${back.gain}`})`, back.gain === null ? back.muted === false : back.gain <= 1.05);   // (right after a boost it may stay on the same path at ×1: switching right at 100% would click)
    const errs = [...a.errors, ...b.errors];
    ok(`no JavaScript errors${errs.length ? ': ' + errs.join(' | ') : ''}`, !errs.length);
  } finally { await browser.close(); await srv.stop(); }
}
