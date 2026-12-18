'use strict';
const test = require('node:test'); const assert = require('node:assert'); const d = require('../src/core/detect');
const resp = (status, body, ct = 'application/json') => ({ status, ok: status < 300, headers: { get: () => ct }, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
test('normalizeUrl и варианты адреса', () => {
  assert.equal(d.normalizeUrl('api.example.com/v1/chat/completions'), 'https://api.example.com/v1');
  assert.equal(d.normalizeUrl(' "https://x.io/v1/models/" '), 'https://x.io/v1');
  assert.equal(d.normalizeUrl('localhost:8000'), 'http://localhost:8000');
  const c = d.candidates('https://docs.example.com/guide').map((x) => x.base);
  assert.ok(c.includes('https://docs.example.com/guide/v1') && c.includes('https://api.example.com/v1') && c.includes('https://docs.example.com/v1'));
});
test('ключ: Bland — не чат, префикс определяет сервис', async () => {
  assert.match(d.guessByKey('org_7958532e31abcdef').notLlm, /Bland/);
  assert.deepEqual(d.guessByKey('sk-or-v1-abc').presets, ['openrouter']);
  const r = await d.detect({ key: 'org_7958532e31abcdef' }, async () => { throw new Error('не должно быть сети'); });
  assert.equal(r.reason, 'notllm');
});
test('находит API: адрес без /v1 и ключ в x-api-key', async () => {
  const f = async (url, init = {}) => {
    const h = init.headers || {};
    if (url === 'https://api.svc.com/v1/models') return h['x-api-key'] === 'K' ? resp(200, { data: [{ id: 'big' }, { id: 'small' }] }) : resp(401, { error: 'no' });
    return resp(404, 'nf', 'text/plain');
  };
  const r = await d.detect({ url: 'https://api.svc.com', key: 'K' }, f);
  assert.equal(r.ok, true); assert.equal(r.base, 'https://api.svc.com/v1'); assert.equal(r.authStyle, 'x-api-key'); assert.deepEqual(r.models, ['big', 'small']);
});
test('нет /models, но чат отвечает → ручная модель; сайт вместо API → понятная причина', async () => {
  const f1 = async (url, init) => (init && init.method === 'POST' && url === 'https://api.q.com/v1/chat/completions' ? resp(400, { error: { message: 'model not found' } }) : resp(404, 'x', 'text/plain'));
  const r1 = await d.detect({ url: 'https://api.q.com/v1/chat/completions', key: 'k' }, f1);
  assert.equal(r1.ok, true); assert.equal(r1.manualModel, true); assert.equal(r1.base, 'https://api.q.com/v1');
  const r2 = await d.detect({ url: 'https://site.com', key: '' }, async () => resp(200, '<html>hi</html>', 'text/html'));
  assert.equal(r2.ok, false); assert.equal(r2.reason, 'html');
  const r3 = await d.detect({ url: 'https://api.z.com/v1', key: 'bad' }, async () => resp(401, { error: 'bad key' }));
  assert.equal(r3.reason, 'auth'); assert.match(r3.message, /ключ/);
});
