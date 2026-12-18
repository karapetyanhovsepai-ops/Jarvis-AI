'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createMock } = require('./mock');
const cloud = require('../src/core/cloud');
const { Log } = require('../src/core/log');
const { runDiagnostics, formatReport } = require('../src/core/diag');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-s-'));
const FAST = { n: 1024, r: 8, p: 1 };   // быстрый scrypt только для проверок

test('облако: шифрование туда-обратно, неверная фраза, подмена данных, шифртекст не содержит секретов', () => {
  const vault = { providers: [{ id: 'a', apiKey: 'sk-top-secret-key-0001' }], prefs: { language: 'ru' } };
  const row = cloud.encryptVault(vault, 'моя кодовая фраза', FAST);
  assert.ok(!JSON.stringify(row).includes('sk-top-secret') && !Buffer.from(row.ciphertext, 'base64').toString('latin1').includes('secret'));
  assert.deepEqual(cloud.decryptVault(row, 'моя кодовая фраза'), vault);
  assert.throws(() => cloud.decryptVault(row, 'другая'), /Неверная кодовая фраза/);
  const raw = Buffer.from(row.ciphertext, 'base64'); raw[raw.length - 1] ^= 1;
  assert.throws(() => cloud.decryptVault({ ...row, ciphertext: raw.toString('base64') }, 'моя кодовая фраза'), /повреждены/);
  assert.notEqual(cloud.encryptVault(vault, 'x', FAST).ciphertext, cloud.encryptVault(vault, 'x', FAST).ciphertext, 'каждый раз новая соль и nonce');
});

test('облако: в хранилище попадают провайдеры и предпочтения, но не параметры безопасности; слияние и замена', () => {
  const s = { providers: [{ id: 'p1', presetId: 'groq', name: 'Groq', apiKey: 'gsk_1', model: 'm', models: [{ id: 'x' }], connected: true }], activeProviderId: 'p1', language: 'ru',
    allowAdmin: true, fsScope: 'anywhere', access: 'full', workspace: 'C:\\secret', toolToggles: { a: false }, cloud: { anonKey: 'k' } };
  const v = cloud.collectVault(s);
  assert.equal(v.providers[0].models, undefined, 'списки моделей не синхронизируются');
  assert.equal(cloud.collectVault({ providers: [{ id: 'o', presetId: 'orbit', name: 'Jarvis Free' }] }).providers.length, 0, 'встроенный Jarvis Free не синхронизируется');
  assert.deepEqual(cloud.applyVault({ providers: [] }, { providers: [{ id: 'o', presetId: 'orbit' }] }), { added: 0, updated: 0 });
  assert.equal(v.providers[0].apiKey, 'gsk_1');
  for (const bad of ['allowAdmin', 'fsScope', 'access', 'workspace', 'toolToggles', 'cloud']) assert.equal(bad in v.prefs, false, bad + ' должен оставаться локальным');
  const dev2 = { providers: [{ id: 'p1', presetId: 'groq', name: 'Старое', apiKey: 'old', model: 'old' }, { id: 'local', presetId: 'ollama', name: 'Локальный' }], allowAdmin: false };
  assert.deepEqual(cloud.applyVault(dev2, v, 'merge'), { added: 0, updated: 1 });
  assert.equal(dev2.providers.find((p) => p.id === 'p1').apiKey, 'gsk_1'); assert.ok(dev2.providers.some((p) => p.id === 'local'), 'локальные остаются при слиянии');
  assert.equal(dev2.allowAdmin, false, 'права администратора не приходят из облака');
  const dev3 = { providers: [{ id: 'x', presetId: 'openai' }] };
  assert.deepEqual(cloud.applyVault(dev3, v, 'replace'), { added: 1, updated: 0 });
  assert.deepEqual(dev3.providers.map((p) => p.id), ['p1']);
});

test('Supabase: регистрация, вход, сохранение, второе устройство восстанавливает всё; чужой аккаунт не видит данные', async (t) => {
  const mock = await createMock(); t.after(() => mock.close());
  const mk = () => new cloud.Supabase({ url: mock.url, anonKey: 'anon-key' });
  const dev1 = mk();
  assert.deepEqual(Object.keys(await dev1.signUp('me@example.com', 'pw123456')), ['session']);
  await assert.rejects(dev1.signUp('me@example.com', 'x'), /already registered/);
  await assert.rejects(dev1.signIn('me@example.com', 'wrong'), /Invalid login/);
  const s1 = await dev1.signIn('me@example.com', 'pw123456');
  const settings = { providers: [{ id: 'p1', presetId: 'openai', name: 'OpenAI работа', apiKey: 'sk-very-secret-abcdef-0123456789', model: 'gpt' }], activeProviderId: 'p1', language: 'ru' };
  await dev1.putVault(s1, cloud.encryptVault(cloud.collectVault(settings), 'фраза', FAST));
  const stored = JSON.stringify(mock.supa.vaults.get(s1.userId));
  assert.ok(!stored.includes('sk-very-secret') && !stored.includes('OpenAI работа'), 'сервер хранит только шифртекст');

  const dev2 = mk(); const s2 = await dev2.signIn('me@example.com', 'pw123456');
  const row = await dev2.getVault(s2);
  const fresh = { providers: [], language: 'auto' };
  assert.deepEqual(cloud.applyVault(fresh, cloud.decryptVault(row, 'фраза')), { added: 1, updated: 0 });
  assert.equal(fresh.providers[0].apiKey, 'sk-very-secret-abcdef-0123456789'); assert.equal(fresh.language, 'ru'); assert.equal(fresh.activeProviderId, 'p1');
  assert.throws(() => cloud.decryptVault(row, 'не та фраза'), /Неверная/);

  const s1b = await dev1.refresh(s1.refreshToken); assert.equal(s1b.userId, s1.userId);
  await dev1.signUp('other@example.com', 'pw');
  const other = await dev1.signIn('other@example.com', 'pw');
  assert.equal(await dev1.getVault(other), null, 'чужого хранилища не видно');
  await assert.rejects(dev1.putVault({ ...other, userId: s1.userId }, { ciphertext: 'x', salt: 'y' }), /row-level security/);
  await assert.rejects(new cloud.Supabase({ url: mock.url, anonKey: 'wrong' }).signIn('a', 'b'), /No API key/);
  mock.supa.confirm = true;
  assert.deepEqual(await mk().signUp('new@example.com', 'pw'), { needsConfirm: true });
  assert.match(cloud.SCHEMA_SQL, /enable row level security[\s\S]*auth\.uid\(\) = user_id/);
});

test('журнал: запись, чтение, фильтры и ротация', () => {
  const dir = tmp(); const log = new Log(dir, 300);
  log.error('agent', 'первая'); log.warn('net', 'вторая'); log.error('tool', 'третья');
  assert.deepEqual(log.recent({ level: 'error' }).map((e) => e.msg), ['первая', 'третья']);
  assert.equal(log.recent({ sinceMs: Date.now() + 1000 }).length, 0);
  for (let i = 0; i < 10; i++) log.error('x', 'a'.repeat(100));
  assert.ok(fs.existsSync(log.file + '.1'), 'старый журнал ушёл в архив');
  assert.ok(log.recent().length > 0);
});

test('диагностика: находит проблемы с ключом, связью и папкой и подсказывает, что делать', async () => {
  const ws = tmp(); const dir = tmp(); const log = new Log(dir); log.error('agent', 'HTTP 429 лимит');
  const settings = { providers: [
    { id: 'a', name: 'Без ключа', presetId: 'openai', apiKey: '', models: [] },
    { id: 'b', name: 'Неверный ключ', presetId: 'groq', apiKey: 'bad', models: [] },
    { id: 'c', name: 'Рабочий', presetId: 'groq', apiKey: 'good', model: 'm', models: [{ id: 'm', check: { ok: true, tools: true } }] },
    { id: 'o', name: 'Jarvis Free', presetId: 'orbit', apiKey: '', models: [] }], activeProviderId: 'c', auto: { enabled: true } };
  const items = await runDiagnostics({
    settings, platform: 'linux', workspace: ws, log, userData: dir,
    run: async (cmd) => (cmd === 'git' ? { code: 0, out: 'git version 2.45', err: '' } : { code: 1, out: '', err: 'x' }),
    listModels: async (p) => (p.apiKey === 'bad' ? { models: [], error: 'HTTP 401: Invalid API Key' } : { models: [{ id: 'm' }], error: '' }),
    fetchImpl: async () => ({ status: 204, ok: true }), voiceInfo: () => ({ ok: false, reason: 'нет провайдера' }), orbitReachable: async () => false
  });
  const by = Object.fromEntries(items.map((i) => [i.id, i]));
  assert.equal(by.workspace.status, 'ok'); assert.equal(by.git.status, 'ok'); assert.equal(by.net.status, 'ok');
  assert.equal(by['prov-a'].status, 'fail'); assert.match(by['prov-a'].hint, /Вставьте ключ/);
  assert.equal(by['prov-b'].status, 'fail'); assert.match(by['prov-b'].hint, /ключ неверный/);
  assert.equal(by['prov-c'].status, 'ok'); assert.match(by['prov-c'].detail, /проверено рабочих: 1/);
  assert.equal(by['prov-o'].status, 'ok');
  assert.equal(by.active.status, 'ok'); assert.equal(by.auto.status, 'ok');
  assert.equal(by.voice.status, 'warn'); assert.equal(by.orbit.status, 'warn');
  assert.equal(by.errors.status, 'warn'); assert.match(by.errors.detail, /429/);
  assert.equal(by.powershell.status, 'skip');
  assert.match(formatReport(items), /✘ Провайдер «Без ключа»[\s\S]*→ Вставьте ключ/);
  const bad = await runDiagnostics({ settings: { providers: [] }, platform: 'linux', workspace: path.join(ws, 'нет'), run: async () => ({ code: 1, out: '', err: '' }), listModels: async () => ({ models: [] }), fetchImpl: async () => { throw new Error('offline'); } });
  assert.equal(bad.find((i) => i.id === 'workspace').status, 'fail'); assert.equal(bad.find((i) => i.id === 'net').status, 'fail'); assert.equal(bad.find((i) => i.id === 'providers').status, 'warn');
});
