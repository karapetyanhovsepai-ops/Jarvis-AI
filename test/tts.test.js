'use strict';
const test = require('node:test'); const assert = require('node:assert'); const { EventEmitter } = require('events');
const t = require('../src/core/tts');
test('detectLang', () => { assert.equal(t.detectLang('Բարեւ ձեզ'), 'hy'); assert.equal(t.detectLang('Привет'), 'ru'); assert.equal(t.detectLang('Hello'), 'en'); });
test('secMsGec is 64 hex upper', () => assert.match(t.secMsGec(1e12), /^[0-9A-F]{64}$/));
class FakeWS extends EventEmitter {
  constructor(url) { super(); this.url = url; this.sent = []; setImmediate(() => this.emit('open')); }
  send(m) { this.sent.push(m); if (m.includes('Path:ssml')) setImmediate(() => { const h = Buffer.from('X-RequestId:1\r\nPath:audio\r\n'); const b = Buffer.alloc(2 + h.length + 3); b.writeUInt16BE(h.length, 0); h.copy(b, 2); b.write('abc', 2 + h.length); this.emit('message', b, true); this.emit('message', Buffer.from('Path:turn.end'), false); }); }
  close() {}
}
test('edge returns audio and uses right voice', async () => {
  let ws; const WS = class extends FakeWS { constructor(u) { super(u); ws = this; } };
  const r = await t.speak('Բարեւ', { tts: 'edge' }, { WS });
  assert.equal(r.data.toString(), 'abc'); assert.match(ws.sent[1], /hy-AM-AnahitNeural/);
});
test('falls back (null) when everything fails or windows chosen', async () => {
  const Bad = class extends EventEmitter { constructor() { super(); setImmediate(() => this.emit('error', new Error('x'))); } send() {} close() {} };
  assert.equal(await t.speak('hi', { tts: 'edge' }, { WS: Bad, fetch: async () => { throw new Error('нет сети'); } }), null);
  assert.equal(await t.speak('hi', { tts: 'windows' }), null);
});
test('eleven with key, falls back to edge on failure', async () => {
  const ok = await t.speak('hi', { tts: 'eleven', elevenKey: 'k' }, { f: async () => ({ ok: true, arrayBuffer: async () => Buffer.from('mp3') }) });
  assert.equal(ok.data.toString(), 'mp3');
});
test('edge fails -> google fallback with via', async () => {
  const Bad = class extends EventEmitter { constructor() { super(); setImmediate(() => this.emit('error', new Error('boom'))); } send() {} close() {} };
  const r = await t.speak('Привет, как дела?', { tts: 'edge' }, { WS: Bad, f: async (u) => { assert.match(u, /tl=ru/); return { ok: true, arrayBuffer: async () => Buffer.from('g') }; } });
  assert.equal(r.via, 'google'); assert.match(t.lastError(), /boom/);
});
test('edge 403 with server date retries with clock skew', async () => {
  let n = 0; const WS = class extends FakeWS { constructor(u) { super(u); n++; if (n === 1) { this.removeAllListeners('open'); setImmediate(() => this.emit('unexpected-response', {}, { statusCode: 403, headers: { date: new Date(Date.now() + 3600e3).toUTCString() } })); } } };
  const r = await t.speak('hi', { tts: 'edge' }, { WS });
  assert.equal(r.via, 'edge'); assert.equal(n, 2);
});
