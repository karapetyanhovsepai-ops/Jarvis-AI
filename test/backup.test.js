'use strict';
const test = require('node:test'); const assert = require('node:assert');
const { pack, unpack } = require('../src/core/backup');
const data = { settings: { providers: [{ id: 'a', apiKey: 'sk-123' }] }, chats: [{ id: 'c1', history: [{ role: 'user', text: 'hi' }] }, { bad: 1 }] };
test('plain backup roundtrip', () => { const t = pack(data, ''); assert.match(t, /sk-123/); const r = unpack(t, ''); assert.equal(r.settings.providers[0].apiKey, 'sk-123'); assert.equal(r.chats.length, 1); });
test('encrypted backup hides key, needs password', () => {
  const t = pack(data, 'password123'); assert.doesNotMatch(t, /sk-123/);
  assert.throws(() => unpack(t, ''), (e) => e.needPass === true);
  assert.throws(() => unpack(t, 'wrongpass1'), /Неверная/);
  assert.equal(unpack(t, 'password123').settings.providers[0].apiKey, 'sk-123');
});
test('rejects foreign file and short password', () => { assert.throws(() => unpack('{"a":1}', ''), /бэкапа/); assert.throws(() => pack(data, 'short'), /8/); });
