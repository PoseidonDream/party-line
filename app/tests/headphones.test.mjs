/* Headphones mode (Settings → Voice): with it on, the microphone runs without echo cancellation and automatic volume
   (a more natural voice; with headphones there's no echo). Switching it restarts the microphone without leaving
   voice. If the speakers do reach the microphone anyway, the echo warning says headphones mode is on and offers to
   turn it off. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, launchBrowser, signUp, joinVoice } from './lib.mjs';

const VOICE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'voice.wav');

export default async function (ok) {
  const srv = await startServer();
  const browser = await launchBrowser({ micFile: VOICE });   // a recorded voice (the noise filter removes test beeps)
  try {
    const a = await signUp(browser, srv.url, 'Deniz');
    const b = await signUp(browser, srv.url, 'Bora');
    for (const p of [a, b]) await joinVoice(p);
    const mic = () => a.evaluate(async () => { const V = await import('/js/voice.js'); const d = await V.diagnostics(); return { hp: d.headphones, ec: d.echoCancel, agc: d.micAutoGain, inVoice: !!d.inVoice, sending: !!(d.send && d.send.live) }; });

    const before = await mic();
    ok('normally the microphone has echo cancellation and automatic volume', before.hp === false && before.ec === true && before.agc === true);
    await a.click('#setBtn'); await a.click('#settings [data-settab="voice"]');
    ok('Settings → Voice has a Headphones mode switch, off', await a.isVisible('#setHeadphones') && !(await a.isChecked('#setHeadphones')));
    await a.check('#setHeadphones');
    await a.waitForFunction(async () => { const V = await import('/js/voice.js'); const d = await V.diagnostics(); return d.echoCancel === false && d.micAutoGain === false; }, null, { timeout: 20000 }).catch(() => {});
    const on = await mic();
    ok(`with headphones mode on, the microphone runs without echo cancellation and automatic volume (${on.ec}, ${on.agc})`, on.hp === true && on.ec === false && on.agc === false);
    ok('…and you stay in voice, still sending', on.inVoice && on.sending);
    ok('…and it’s remembered on this device', await a.evaluate(() => JSON.parse(localStorage.getItem('pl:settings')).headphones === true));
    await a.keyboard.press('Escape');

    // The echo warning, with headphones mode on, offers to turn it off
    await a.evaluate(async () => {
      const V = await import('/js/voice.js'), { audioCtx } = await import('/js/util.js');
      const c = audioCtx(); let stream = null, an = null;
      setInterval(() => {   // Bora's voice, 150 ms late, in what the echo check hears from Deniz's microphone
        const p = [...V.V.peers.values()][0], s = p && (p.stream || (p.audioEl && p.audioEl.srcObject));
        if (s && s !== stream) { stream = s; const src = c.createMediaStreamSource(s), d = c.createDelay(1); an = c.createAnalyser(); an.fftSize = 512; d.delayTime.value = 0.15; src.connect(d); d.connect(an); }
        if (an && V.localMeter.analyser !== an) V.localMeter.analyser = an;
      }, 250);
    });
    await a.waitForSelector('.toast:has-text("headphones mode is on")', { timeout: 60000 });
    ok('if speakers reach the microphone, the echo warning says headphones mode is on', true);
    await a.click('.toast:has-text("headphones mode is on") button');
    await a.waitForFunction(async () => { const V = await import('/js/voice.js'); const d = await V.diagnostics(); return d.echoCancel === true && d.micAutoGain === true && d.headphones === false; }, null, { timeout: 20000 }).catch(() => {});
    const off = await mic();
    ok(`…and its button turns headphones mode off (headphones ${off.hp}, echo cancellation ${off.ec}, automatic volume ${off.agc})`, off.hp === false && off.ec === true && off.agc === true);

    const errs = [...a.errors, ...b.errors];
    ok(`no JavaScript errors${errs.length ? ': ' + errs.join(' | ') : ''}`, !errs.length);
  } finally { await browser.close(); await srv.stop(); }
}
