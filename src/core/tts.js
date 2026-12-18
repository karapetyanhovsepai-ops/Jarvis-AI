'use strict';
// Озвучка для Live: Edge TTS (бесплатно, без ключа) → ElevenLabs (по желанию, свой ключ). Запасной голос Windows — в окне Live.
const crypto = require('crypto');

const detectLang = (t) => (/[\u0531-\u058F]/.test(t) ? 'hy' : /[\u0400-\u04FF]/.test(t) ? 'ru' : 'en');
const EDGE_VOICES = { f: { hy: 'hy-AM-AnahitNeural', ru: 'ru-RU-SvetlanaNeural', en: 'en-US-AriaNeural' }, m: { hy: 'hy-AM-HaykNeural', ru: 'ru-RU-DmitryNeural', en: 'en-US-GuyNeural' } };
const TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4', CHROME = '143.0.3650.75';

let skewMs = 0;                       // поправка на неточные часы ПК (Edge отклоняет запрос, если время сильно расходится)
function secMsGec(now = Date.now() + skewMs) {
  const ticks = Math.floor((now / 1000 + 11644473600) / 300) * 300 * 1e7;
  return crypto.createHash('sha256').update(`${ticks}${TOKEN}`, 'ascii').digest('hex').toUpperCase();
}
const esc = (s) => String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
const ts = () => new Date().toString().replace(/\(.*\)/, '');

function edgeSpeak(text, { rate = 1, gender = 'f', WS = require('ws'), timeoutMs = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    const lang = detectLang(text), id = crypto.randomUUID().replace(/-/g, '');
    const url = `wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=${TOKEN}&ConnectionId=${id}&Sec-MS-GEC=${secMsGec()}&Sec-MS-GEC-Version=1-${CHROME}`;
    const ws = new WS(url, { headers: { Origin: 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold', 'User-Agent': `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME.split('.')[0]}.0.0.0 Safari/537.36 Edg/${CHROME.split('.')[0]}.0.0.0` } });
    const parts = []; let settled = false;
    const done = (fn, v) => { if (settled) return; settled = true; clearTimeout(timer); try { ws.close(); } catch { /* ок */ } fn(v); };
    const timer = setTimeout(() => done(reject, new Error('Edge TTS: таймаут')), timeoutMs);
    ws.on('open', () => {
      ws.send(`X-Timestamp:${ts()}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}`);
      const pct = Math.round((Math.min(2, Math.max(0.5, rate)) - 1) * 100);
      ws.send(`X-RequestId:${id}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${ts()}Z\r\nPath:ssml\r\n\r\n<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='${lang}'><voice name='${EDGE_VOICES[gender === 'm' ? 'm' : 'f'][lang]}'><prosody pitch='+0Hz' rate='${pct >= 0 ? '+' : ''}${pct}%' volume='+0%'>${esc(text)}</prosody></voice></speak>`);
    });
    ws.on('message', (data, isBinary) => {
      if (isBinary) { const n = data.readUInt16BE(0); if (data.slice(2, 2 + n).toString().includes('Path:audio')) parts.push(data.slice(2 + n)); }
      else if (String(data).includes('Path:turn.end')) done(parts.length ? resolve : reject, parts.length ? { mime: 'audio/mpeg', data: Buffer.concat(parts) } : new Error('Edge TTS: пустой ответ'));
    });
    ws.on('unexpected-response', (_req, res) => { const e = new Error('Edge TTS: HTTP ' + res.statusCode); e.serverDate = res.headers && res.headers.date; done(reject, e); });
    ws.on('error', (e) => done(reject, e));
    ws.on('close', () => done(reject, new Error('Edge TTS: соединение закрыто')));
  });
}

function splitText(t, n) {
  const out = []; let cur = '';
  for (const w of String(t).split(/(?<=[.!?։…,;:])\s+|\s+/)) {
    if ((cur + ' ' + w).trim().length > n && cur) { out.push(cur); cur = w; } else cur = (cur + ' ' + w).trim();
  }
  if (cur) out.push(cur); return out;
}
// Запасной бесплатный голос: Google Translate TTS (ru/en/hy). Звучит проще Edge, зато работает почти везде.
async function googleSpeak(text, { f = fetch } = {}) {
  const lang = detectLang(text), bufs = [];
  for (const p of splitText(text, 180).slice(0, 4)) {
    const r = await f(`https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${lang}&q=${encodeURIComponent(p)}`, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error('Google TTS: ' + r.status);
    bufs.push(Buffer.from(await r.arrayBuffer()));
  }
  return { mime: 'audio/mpeg', data: Buffer.concat(bufs) };
}

async function elevenSpeak(text, { key, voice, f = fetch }) {
  const lang = detectLang(text);
  const r = await f(`https://api.elevenlabs.io/v1/text-to-speech/${voice || '21m00Tcm4TlvDq8ikWAM'}?output_format=mp3_44100_128`, {
    method: 'POST', headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
    body: JSON.stringify({ text, model_id: lang === 'hy' ? 'eleven_v3' : 'eleven_multilingual_v2' }), signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error('ElevenLabs: ' + r.status);
  return { mime: 'audio/mpeg', data: Buffer.from(await r.arrayBuffer()) };
}

// engine: 'edge' | 'eleven' | 'windows'. Возвращает аудио или null — тогда окно Live говорит голосом Windows.
let lastError = '';
async function speak(text, live = {}, deps = {}) {
  const order = live.tts === 'windows' ? [] : live.tts === 'eleven' && live.elevenKey ? ['eleven', 'edge', 'google'] : ['edge', 'google'];
  for (const e of order) {
    const run = () => (e === 'eleven' ? elevenSpeak(text, { key: live.elevenKey, voice: live.elevenVoice, f: deps.f })
      : e === 'edge' ? edgeSpeak(text, { rate: live.rate, gender: live.voiceGender, WS: deps.WS }) : googleSpeak(text, { f: deps.f }));
    try { const r = await run(); r.via = e; return r; }
    catch (err) {
      if (e === 'edge' && err.serverDate) {            // часы ПК отстают/спешат: берём время сервера и пробуем ещё раз
        const d = Date.parse(err.serverDate);
        if (Number.isFinite(d)) { skewMs = d - Date.now(); try { const r = await run(); r.via = e; return r; } catch (err2) { err = err2; } }
      }
      if (e !== 'google') lastError = String(err.message || err);
    }
  }
  return null;
}
module.exports = { lastError: () => lastError, googleSpeak, speak, detectLang, secMsGec, edgeSpeak };
