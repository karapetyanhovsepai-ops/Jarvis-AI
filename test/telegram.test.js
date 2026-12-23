'use strict';
const test = require('node:test'); const assert = require('node:assert'); const t = require('../src/core/telegram');
const ok = (result) => async () => ({ status: 200, json: async () => ({ ok: true, result }) });
test('telegram: отправка, разбиение, понятные ошибки', async () => {
  const sent = []; const f = async (url, init) => { sent.push([url, JSON.parse(init.body)]); return { status: 200, json: async () => ({ ok: true, result: { message_id: sent.length } }) }; };
  assert.deepEqual(await t.sendMessage('T0K', '-100123', 'привет', f), [1]); assert.match(sent[0][0], /\/botT0K\/sendMessage$/); assert.equal(sent[0][1].chat_id, '-100123');
  const long = ('слово '.repeat(1500)).trim(); const ids = await t.sendMessage('T0K', 1, long, f); assert.ok(ids.length >= 2 && t.split(long).every((p) => p.length <= 4000));
  await assert.rejects(t.call('x', 'getMe', {}, async () => ({ status: 401, json: async () => ({ ok: false, description: 'Unauthorized' }) })), /токен неверный/);
  await assert.rejects(t.call('x', 'sendMessage', {}, async () => ({ status: 400, json: async () => ({ ok: false, description: 'Bad Request: chat not found' }) })), /напишите боту первым/);
  await assert.rejects(t.call('', 'getMe'), /токен/);
});
test('telegram: разбор обновлений и доступ к разрешённым чатам', () => {
  const u = t.parseUpdate({ update_id: 5, message: { chat: { id: 42, first_name: 'Ann', type: 'private' }, from: { username: 'ann' }, text: 'hi', date: 100 } });
  assert.deepEqual([u.chat.id, u.chat.title, u.from, u.text], ['42', 'Ann', '@ann', 'hi']);
  assert.equal(t.parseUpdate({ update_id: 6, channel_post: { chat: { id: -100, title: 'Канал', type: 'channel' }, text: 'пост', date: 1 } }).chat.title, 'Канал');
  const cfg = { chats: [{ id: '-100', title: 'Мой канал' }, { id: '7', title: 'Дом', username: 'home' }] };
  assert.equal(t.isAllowed(cfg, -100), true); assert.equal(t.isAllowed(cfg, '999'), false);
  assert.equal(t.resolveChat(cfg).id, '-100'); assert.equal(t.resolveChat(cfg, 'дом').id, '7'); assert.equal(t.resolveChat(cfg, '@home').id, '7'); assert.equal(t.resolveChat(cfg, 'нету'), null);
});
