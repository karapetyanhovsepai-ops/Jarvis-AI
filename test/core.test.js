'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createMock } = require('./mock');
const P = require('../src/core/providers');
const { createTools, resolveIn, toSendKeys } = require('../src/core/tools');
const { runAgent } = require('../src/core/agent');
process.env.ORBIT_TEST = '1';
const { Store } = require('../src/core/store');
const { loginOpenRouter } = require('../src/core/oauth');

let mock;
test.before(async () => { mock = await createMock(); });
test.after(() => mock.close());

const oa = (extra = {}) => ({ kind: 'openai', baseUrl: mock.url + '/v1', apiKey: 'good', model: 'text-model', ...extra });
const an = (extra = {}) => ({ kind: 'anthropic', baseUrl: mock.url, apiKey: 'sk-ant-good', model: 'claude-tool', ...extra });
const tmpdir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'minis-'));

test('listModels: OpenAI-совместимый, бесплатные и подсказки tools', async () => {
  const r = await P.listModels(oa());
  assert.equal(r.error, '');
  const ids = r.models.map((m) => m.id);
  assert.ok(ids.includes('gemini-x'), 'префикс models/ снят');
  assert.equal(r.models.find((m) => m.id === 'meta/free-one:free').free, true);
  assert.equal(r.models.find((m) => m.id === 'tool-model').toolsHint, true);
});

test('listModels: неверный ключ даёт понятную ошибку', async () => {
  const r = await P.listModels(oa({ apiKey: 'bad' }));
  assert.match(r.error, /401.*Incorrect API key/);
  assert.equal(r.models.length, 0);
});

test('listModels: нет связи', async () => {
  const r = await P.listModels({ kind: 'openai', baseUrl: 'http://127.0.0.1:1/v1', apiKey: '' });
  assert.match(r.error, /Нет связи/);
});

test('listModels: Anthropic', async () => {
  const r = await P.listModels(an());
  assert.deepEqual(r.models.map((m) => m.id), ['claude-tool', 'claude-other']);
  const bad = await P.listModels(an({ apiKey: 'nope' }));
  assert.match(bad.error, /401/);
});

test('chat OpenAI: стрим текста', async () => {
  let acc = '';
  const r = await P.chat(oa(), { history: [{ role: 'user', text: 'hi' }], onText: (t) => (acc += t) });
  assert.equal(r.text, 'Привет, мир'); assert.equal(acc, 'Привет, мир'); assert.equal(r.error, '');
});

test('chat OpenAI: стрим вызова инструмента по кускам', async () => {
  const r = await P.chat(oa({ model: 'tool-model' }), { history: [{ role: 'user', text: 'list' }], tools: [{ name: 'list_dir', description: 'd', schema: { type: 'object' } }] });
  assert.equal(r.toolCalls.length, 1);
  assert.equal(r.toolCalls[0].name, 'list_dir');
  assert.deepEqual(JSON.parse(r.toolCalls[0].args), { path: '.' });
});

test('chat Anthropic: стрим текста и tool_use', async () => {
  const r = await P.chat(an(), { history: [{ role: 'user', text: 'list' }], tools: [{ name: 'list_dir', description: 'd', schema: { type: 'object' } }] });
  assert.equal(r.text, 'Смотрю.');
  assert.deepEqual(r.toolCalls.map((c) => [c.id, c.name, JSON.parse(c.args)]), [['toolu_1', 'list_dir', { path: '.' }]]);
});

test('chat: HTTP-ошибка возвращается как error, без исключения', async () => {
  const r = await P.chat(oa({ model: 'broken' }), { history: [{ role: 'user', text: 'x' }] });
  assert.match(r.error, /404.*does not exist/);
});

test('checkModel: работает + инструменты / без инструментов / не работает', async () => {
  const a = await P.checkModel(oa(), 'tool-model');
  assert.deepEqual([a.ok, a.tools], [true, true]);
  const b = await P.checkModel(oa(), 'notools-model');
  assert.deepEqual([b.ok, b.tools], [true, false]);
  const c = await P.checkModel(oa(), 'broken');
  assert.equal(c.ok, false); assert.match(c.error, /404/);
  const d = await P.checkModel(an(), 'claude-tool');
  assert.equal(d.ok, true);
});

test('история → OpenAI: картинки идут после всех tool-сообщений', () => {
  const m = P.toOpenAI('sys', [
    { role: 'user', text: 'a' },
    { role: 'assistant', text: '', toolCalls: [{ id: '1', name: 'screenshot', args: '{}' }, { id: '2', name: 'list_dir', args: '{}' }] },
    { role: 'tool', id: '1', name: 'screenshot', text: 'shot', images: [{ mime: 'image/png', b64: 'AAA' }] },
    { role: 'tool', id: '2', name: 'list_dir', text: 'files' }
  ]);
  assert.deepEqual(m.map((x) => x.role), ['system', 'user', 'assistant', 'tool', 'tool', 'user']);
  assert.equal(m[5].content[1].image_url.url, 'data:image/png;base64,AAA');
});

test('история → Anthropic: tool_result с картинкой, роли чередуются', () => {
  const m = P.toAnthropic([
    { role: 'user', text: 'a' },
    { role: 'assistant', text: 'ok', toolCalls: [{ id: '1', name: 'screenshot', args: '{}' }] },
    { role: 'tool', id: '1', name: 'screenshot', text: 'shot', images: [{ mime: 'image/png', b64: 'AAA' }] },
    { role: 'user', text: 'next' }
  ]);
  assert.deepEqual(m.map((x) => x.role), ['user', 'assistant', 'user']);
  assert.equal(m[2].content[0].type, 'tool_result');
  assert.equal(m[2].content[0].content[1].type, 'image');
  assert.equal(m[2].content[1].type, 'text');
});

// ---------- инструменты ----------

test('resolveIn: выход за рабочую папку запрещён', () => {
  const ws = tmpdir();
  const s = { workspace: ws };
  assert.ok(resolveIn(s, 'a/b.txt').startsWith(ws));
  assert.equal(resolveIn(s, '../x'), null);
  assert.equal(resolveIn(s, path.resolve(ws, '..', 'other')), null);
  assert.equal(resolveIn(s, ''), null);
});

test('инструменты: write/edit/read/list/search', async () => {
  const ws = tmpdir(); const s = { workspace: ws };
  const t = createTools({ getSettings: () => s, openExternal() {}, screenshot: null });
  const run = (n, a) => t.find(n).run(a, {});
  assert.match(await run('write_file', { path: 'src/a.txt', content: 'one\r\ntwo\r\nthree' }), /Wrote/);
  assert.match(await run('edit_file', { path: 'src/a.txt', old_text: 'two\nthree', new_text: 'TWO\nTHREE' }), /Edited/);   // LF → CRLF
  assert.match(await run('read_file', { path: 'src/a.txt' }), /TWO/);
  assert.match(await run('edit_file', { path: 'src/a.txt', old_text: 'nope', new_text: 'x' }), /not found/);
  assert.match(await run('list_dir', { path: '.' }), /\[D\] src/);
  assert.match(await run('search_files', { pattern: 'three', glob: '*.txt' }), /src[\\/]a\.txt:3/);
  assert.match(await run('read_file', { path: '../etc/passwd' }), /outside the workspace/);
  assert.match(t.find('write_file').preview({ path: 'src/a.txt', content: 'x' }), /Перезаписать/);
});

test('run_command: вывод, код возврата, таймаут', { skip: process.platform === 'win32' }, async () => {
  const ws = tmpdir(); const t = createTools({ getSettings: () => ({ workspace: ws }), openExternal() {}, screenshot: null });
  const r = await t.find('run_command').run({ command: 'echo привет; exit 3' }, {});
  assert.match(r, /exit code: 3/); assert.match(r, /привет/);
  const slow = await t.find('run_command').run({ command: 'sleep 20', timeout_sec: 5 }, {});
  assert.match(slow, /TIMEOUT/);
});

test('toSendKeys', () => {
  assert.equal(toSendKeys('ctrl+shift+s'), '^+s'); assert.equal(toSendKeys('enter'), '{ENTER}'); assert.equal(toSendKeys('win+r'), null);
});

// ---------- агентный цикл ----------

function harness(extra = {}) {
  const ws = tmpdir();
  const settings = { workspace: ws, access: 'full', toolToggles: {} };
  const tools = createTools({ getSettings: () => settings, openExternal() {}, screenshot: null });
  const events = []; const history = [];
  return { ws, settings, tools, events, history, emit: (e) => events.push(e), ...extra };
}

test('агент: инструмент без подтверждения → итоговый ответ', async () => {
  const h = harness(); h.history.push({ role: 'user', text: 'list' });
  await runAgent({ provider: oa({ model: 'tool-model' }), tools: h.tools, settings: h.settings, history: h.history, emit: h.emit, ask: async () => assert.fail('не должен спрашивать') });
  assert.deepEqual(h.history.map((m) => m.role), ['user', 'assistant', 'tool', 'assistant']);
  assert.match(h.history[3].text, /^Готово:/);
  const states = h.events.filter((e) => e.type === 'tool').map((e) => e.state);
  assert.deepEqual(states, ['pending', 'running', 'ok']);
});

test('агент: опасный инструмент — разрешить / отклонить / всегда', async () => {
  const sessionAllowed = new Set();
  let asked = 0;
  for (const [decision, expectFile] of [['once', true], ['deny', false]]) {
    const h = harness(); h.history.push({ role: 'user', text: 'write file' });
    await runAgent({ provider: oa({ model: 'tool-model' }), tools: h.tools, settings: h.settings, history: h.history, emit: h.emit, sessionAllowed, ask: async (q) => { asked++; assert.equal(q.name, 'write_file'); assert.match(q.preview, /hello\.txt/); return decision; } });
    assert.equal(fs.existsSync(path.join(h.ws, 'out/hello.txt')), expectFile, decision);
    if (!expectFile) assert.equal(h.history.find((m) => m.role === 'tool').denied, true);
  }
  const h = harness(); h.history.push({ role: 'user', text: 'write file' });
  await runAgent({ provider: oa({ model: 'tool-model' }), tools: h.tools, settings: h.settings, history: h.history, emit: h.emit, sessionAllowed, ask: async () => 'session' });
  assert.ok(sessionAllowed.has('write_file'));
  const h2 = harness(); h2.history.push({ role: 'user', text: 'write file' });
  await runAgent({ provider: oa({ model: 'tool-model' }), tools: h2.tools, settings: h2.settings, history: h2.history, emit: h2.emit, sessionAllowed, ask: async () => assert.fail('уже разрешено на сессию') });
  assert.ok(fs.existsSync(path.join(h2.ws, 'out/hello.txt')));
  assert.equal(asked, 2);
});

test('агент: режим «только чтение» скрывает опасные инструменты', async () => {
  const h = harness(); h.settings.access = 'readonly'; h.history.push({ role: 'user', text: 'write file' });
  mock.seen.length = 0;
  await runAgent({ provider: oa({ model: 'tool-model' }), tools: h.tools, settings: h.settings, history: h.history, emit: h.emit, ask: async () => 'once' });
  const names = mock.seen[0].tools.map((t) => t.function.name);
  assert.ok(names.includes('read_file')); assert.ok(!names.includes('write_file')); assert.ok(!names.includes('run_command')); assert.ok(!names.includes('screenshot'));
  assert.ok(!fs.existsSync(path.join(h.ws, 'out/hello.txt')));
  assert.equal(h.history.find((m) => m.role === 'tool').denied, true);
});

test('агент: Стоп во время ожидания подтверждения не оставляет «висящих» вызовов', async () => {
  const h = harness(); h.history.push({ role: 'user', text: 'write file' });
  const ac = new AbortController();
  await assert.rejects(runAgent({ provider: oa({ model: 'tool-model' }), tools: h.tools, settings: h.settings, history: h.history, emit: h.emit, signal: ac.signal,
    ask: () => new Promise((res) => { setTimeout(() => ac.abort(), 20); setTimeout(() => res('deny'), 5000).unref(); }) }), { name: 'AbortError' });
  const calls = h.history.filter((m) => m.role === 'assistant').flatMap((m) => m.toolCalls || []).map((c) => c.id);
  const results = h.history.filter((m) => m.role === 'tool').map((m) => m.id);
  assert.deepEqual(results.sort(), calls.sort());
});

test('агент + Anthropic: полный круг с tool_result', async () => {
  const h = harness(); h.history.push({ role: 'user', text: 'list' });
  await runAgent({ provider: an(), tools: h.tools, settings: h.settings, history: h.history, emit: h.emit, ask: async () => 'once' });
  assert.equal(h.history.at(-1).text, 'Claude: готово');
});

test('агент: ошибка провайдера доходит до интерфейса', async () => {
  const h = harness(); h.history.push({ role: 'user', text: 'x' });
  await runAgent({ provider: oa({ apiKey: 'bad', model: 'broken' }), tools: h.tools, settings: h.settings, history: h.history, emit: h.emit, ask: async () => 'once' });
  assert.ok(h.events.some((e) => e.type === 'error'));
});

// ---------- хранилище и вход ----------

test('store: ключи шифруются на диске, чаты без скриншотов', () => {
  const dir = tmpdir();
  const crypto = { encrypt: (s) => 'ENC:' + Buffer.from(s).toString('base64'), decrypt: (s) => Buffer.from(s.replace(/^ENC:/, ''), 'base64').toString() };
  const st = new Store(dir, crypto);
  st.saveSettings({ providers: [{ id: 'p', apiKey: 'sk-secret' }], activeProviderId: 'p', workspace: '', access: 'full', toolToggles: {} });
  assert.ok(!fs.readFileSync(path.join(dir, 'settings.json'), 'utf8').includes('sk-secret'));
  assert.equal(st.loadSettings().providers[0].apiKey, 'sk-secret');
  st.saveChat({ id: 'c1', title: 'T', updated: 5, history: [{ role: 'tool', id: '1', text: 'shot', images: [{ mime: 'image/png', b64: 'AAA' }] }] });
  assert.ok(!fs.readFileSync(path.join(dir, 'chats/c1.json'), 'utf8').includes('AAA'));
  assert.equal(st.listChats()[0].title, 'T');
  st.deleteChat('c1'); assert.equal(st.listChats().length, 0);
  assert.deepEqual(new Store(tmpdir()).loadSettings().providers, []);
});

test('OpenRouter OAuth PKCE: браузер → callback → ключ', async () => {
  let authUrl;
  const { key } = await loginOpenRouter({
    base: mock.url, timeoutMs: 5000,
    openExternal: async (u) => { authUrl = new URL(u); setTimeout(() => fetch(`${authUrl.searchParams.get('callback_url')}?code=good-code`), 20); }
  });
  assert.match(key, /^sk-or-v1-/);
  assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(authUrl.searchParams.get('code_challenge').length >= 43);
});

test('OpenRouter OAuth: отмена и неверный код', async () => {
  await assert.rejects(loginOpenRouter({ base: mock.url, timeoutMs: 5000, openExternal: async (u) => { const cb = new URL(u).searchParams.get('callback_url'); setTimeout(() => fetch(`${cb}?code=wrong`), 20); } }), /bad code/);
  const ac = new AbortController();
  await assert.rejects(loginOpenRouter({ base: mock.url, signal: ac.signal, openExternal: async () => setTimeout(() => ac.abort(), 20) }), /отменён/);
});

// ---------- новые возможности ----------
const R = require('../src/core/router');
const K = require('../src/core/pins');
const { canSee, isFailoverError, allowedTools } = require('../src/core/agent');

test('изображения в сообщении пользователя: OpenAI и Anthropic', () => {
  const h = [{ role: 'user', text: 'что тут?', images: [{ mime: 'image/png', b64: 'QQ==' }] }];
  const o = P.toOpenAI('', h)[0].content;
  assert.equal(o[0].text, 'что тут?'); assert.equal(o[1].image_url.url, 'data:image/png;base64,QQ==');
  const a = P.toAnthropic(h)[0].content;
  assert.deepEqual(a.map((b) => b.type), ['image', 'text']);
});

test('router: сила моделей и классификация задач', () => {
  const pw = Object.fromEntries(['gpt-4o-mini', 'gpt-4o', 'claude-sonnet-4.5', 'llama-3.1-8b-instant', 'google/gemma-2-9b-it:free', 'gemini-2.5-flash-lite'].map((m) => [m, R.power(m)]));
  assert.deepEqual(pw, { 'gpt-4o-mini': 2, 'gpt-4o': 3, 'claude-sonnet-4.5': 3, 'llama-3.1-8b-instant': 1, 'google/gemma-2-9b-it:free': 1, 'gemini-2.5-flash-lite': 1 });
  assert.equal(R.classify('Привет!').tier, 'light');
  assert.equal(R.classify('Сделай рефакторинг модуля авторизации и проанализируй баги').tier, 'heavy');
  assert.equal(R.classify('создай файл notes.md').tier, 'normal');
  assert.equal(R.classify('открой Opera GX').needsVision, false);
  assert.equal(R.classify('что на экране?').needsVision, true);
});

test('router: выбор модели под задачу, бесплатные и без инструментов исключаются', () => {
  const ok = (tools = true, ms = 500) => ({ ok: true, tools, ms });
  const settings = { auto: { prefer: 'balanced' }, providers: [
    { id: 'a', presetId: 'openrouter', name: 'OR', hasKey: true, connected: true, models: [
      { id: 'meta/llama-3.1-8b-instruct:free', free: true, check: ok() }, { id: 'anthropic/claude-sonnet-4.5', check: ok() },
      { id: 'openai/gpt-4o-mini', check: ok() }, { id: 'x/no-tools', check: ok(false) }, { id: 'y/unchecked' }, { id: 'z/dead', check: { ok: false } }] },
    { id: 'b', presetId: 'openai', name: 'OA', hasKey: true, connected: false, models: [{ id: 'gpt-4o', check: ok() }] },
    { id: 'c', presetId: 'groq', name: 'GQ', hasKey: true, connected: true, autoInclude: false, models: [{ id: 'llama-3.3-70b-versatile', check: ok() }] }] };
  const best = (text) => R.rank(settings, R.classify(text))[0].model;
  assert.equal(best('привет'), 'meta/llama-3.1-8b-instruct:free');
  assert.equal(best('Сделай рефакторинг архитектуры и проанализируй баги'), 'anthropic/claude-sonnet-4.5');
  const all = R.rank(settings, R.classify('Сделай рефакторинг архитектуры и проанализируй баги')).map((c) => c.model);   // модели без инструментов — только для простых вопросов
  assert.ok(R.rank(settings, R.classify('привет')).some((c) => c.model === 'x/no-tools'), 'для простого вопроса без инструментов допустимо');
  assert.ok(!all.includes('x/no-tools') && !all.includes('y/unchecked') && !all.includes('z/dead') && !all.includes('gpt-4o') && !all.includes('llama-3.3-70b-versatile'));
  settings.auto.prefer = 'quality';
  assert.equal(best('привет'), 'anthropic/claude-sonnet-4.5');
});

test('pins: файл (с перечиванием с диска), папка, заметка, ссылка', async () => {
  const dir = tmpdir(); const f = path.join(dir, 'a.txt'); fs.writeFileSync(f, 'версия 1');
  const pf = await K.makeFilePin(f);
  assert.equal(pf.name, 'a.txt');
  fs.writeFileSync(f, 'версия 2');
  assert.match(await K.renderPins([pf]), /версия 2/);   // актуальное содержимое
  fs.unlinkSync(f);
  assert.match(await K.renderPins([pf]), /недоступен — показана сохранённая копия[\s\S]*версия 1/);
  fs.writeFileSync(path.join(dir, 'b.bin'), Buffer.from([1, 0, 2, 0]));
  await assert.rejects(K.makeFilePin(path.join(dir, 'b.bin')), /не текстовый/);
  fs.mkdirSync(path.join(dir, 'sub'));
  assert.match((await K.makeFolderPin(dir)).text, /\[D\] sub/);
  assert.equal(K.makeNotePin('  всегда отвечай кратко  ').type, 'note');
  assert.throws(() => K.makeNotePin('  '), /пустая/);
  const url = await K.makeUrlPin('http://x.test/', async () => ({ ok: true, text: async () => '<html><script>x()</script><h1>Заголовок</h1><p>Текст &amp; ещё</p></html>' }));
  assert.equal(url.text, 'Заголовок Текст & ещё');
  assert.equal(await K.renderPins([]), '');
});

test('голосовой ввод: распознавание через /audio/transcriptions', async () => {
  const r = await P.transcribe(oa(), { bytes: Buffer.from('fakeaudio'), mime: 'audio/webm;codecs=opus', language: 'ru' });
  assert.equal(r.error, ''); assert.equal(r.text, 'привет, это голос');
  const a = mock.seen.filter((x) => x.audio).pop();
  assert.match(a.raw, /name="model"[\s\S]*whisper-1/); assert.match(a.raw, /name="language"[\s\S]*ru/); assert.match(a.raw, /filename="voice\.webm"/);
  const bad = await P.transcribe(oa({ apiKey: 'nope' }), { bytes: Buffer.from('x') });
  assert.match(bad.error, /401/);
  assert.equal(P.defaultSttModel({ baseUrl: 'https://api.groq.com/openai/v1' }), 'whisper-large-v3-turbo');
});

test('failover: при лимите 429 агент переключается на другой аккаунт', async () => {
  const h = harness(); h.history.push({ role: 'user', text: 'list' });
  const t0 = Date.now();
  await runAgent({
    candidates: [{ provider: oa({ apiKey: 'limited', model: 'tool-model' }), label: 'Аккаунт 1' }, { provider: oa({ apiKey: 'good', model: 'tool-model' }), label: 'Аккаунт 2' }],
    tools: h.tools, settings: h.settings, history: h.history, emit: h.emit, ask: async () => 'once'
  });
  assert.ok(Date.now() - t0 < 2500, 'без долгих повторов при наличии запасного аккаунта');
  assert.match(h.history.at(-1).text, /^Готово:/);
  assert.ok(h.events.some((e) => e.type === 'status' && /Аккаунт 1.*Аккаунт 2/.test(e.text)));
  const models = h.events.filter((e) => e.type === 'model');
  assert.equal(models.length, 2); assert.match(models[1].reason, /переключение/);
});

test('failover не срабатывает на единственном кандидате: ошибка показывается', async () => {
  const h = harness(); h.history.push({ role: 'user', text: 'x' });
  await runAgent({ provider: oa({ apiKey: 'good', model: 'broken' }), tools: h.tools, settings: h.settings, history: h.history, emit: h.emit, ask: async () => 'once' });
  assert.ok(h.events.some((e) => e.type === 'error' && /404/.test(e.text)));
  assert.equal(isFailoverError('HTTP 400: invalid JSON in request'), false);
  assert.equal(isFailoverError('HTTP 413: Prompt too long'), true, 'слишком длинный запрос — повод сменить модель');
  assert.equal(isFailoverError('HTTP 429: Rate limit'), true);
});

test('зависшая модель: тайм-аут вместо бесконечного ожидания', async () => {
  const t0 = Date.now();
  const r = await P.chat(oa({ model: 'hang' }), { history: [{ role: 'user', text: 'x' }], idleMs: 400 });
  assert.match(r.error, /не отвечает/);
  assert.ok(Date.now() - t0 < 3000);
});

test('зацикливание: тот же вызов 3-й раз отклоняется, 5-й останавливает запуск', async () => {
  const h = harness(); h.history.push({ role: 'user', text: 'go' });
  await assert.rejects(runAgent({ provider: oa({ model: 'loop-model' }), tools: h.tools, settings: h.settings, history: h.history, emit: h.emit, ask: async () => 'once' }), { loop: true });
  assert.ok(h.events.some((e) => e.type === 'error' && /зациклился/.test(e.text)));
  const results = h.history.filter((m) => m.role === 'tool').map((m) => m.text);
  assert.match(results[2], /already made this exact call/);
  const ids = h.history.filter((m) => m.role === 'assistant').flatMap((m) => m.toolCalls || []).map((c) => c.id);
  assert.equal(h.history.filter((m) => m.role === 'tool').length, ids.length);
});

test('скриншоты и click_at скрыты у моделей без зрения, ui_* доступны', () => {
  const tools = createTools({ getSettings: () => ({ workspace: tmpdir() }), openExternal() {}, screenshot: null });
  const s = { access: 'full', toolToggles: {} };
  const blind = allowedTools(tools.list, s, { vision: false }).map((t) => t.name);
  assert.ok(!blind.includes('screenshot') && !blind.includes('click_at'));
  for (const n of ['open_app', 'ui_list', 'ui_click', 'ui_type', 'key_press', 'list_windows']) assert.ok(blind.includes(n), n);
  assert.ok(allowedTools(tools.list, s, { vision: true }).some((t) => t.name === 'screenshot'));
  assert.equal(canSee('gpt-4o'), true); assert.equal(canSee('llama-3.1-8b-instant'), false);
});


// ---------- Jarvis Free ----------
test('Jarvis Free: «orbit» перебирает бесплатные модели, помнит удачную, внятная ошибка при недоступности', async () => {
  P.configureOrbit({ discoveryUrl: mock.url + '/orbit/models', chatBase: mock.url + '/orbit/openai', retries: 0 });
  const orbit = { presetId: 'orbit', kind: 'openai', baseUrl: 'x', apiKey: '', model: 'orbit' };
  assert.deepEqual((await P.listModels(orbit)).models.map((m) => m.id), ['orbit']);   // без сети
  assert.deepEqual(await P.orbitModels(), ['openai', 'mistral', 'openai-fast', 'flaky'], 'персонажи без tools отброшены, предпочтительные впереди');

  mock.orbit.order.length = 0;
  let streamed = '';
  const r = await P.chat(orbit, { history: [{ role: 'user', text: 'привет' }], onText: (t) => (streamed += t) });
  assert.equal(r.error, ''); assert.equal(r.text, 'orbit-ok:mistral'); assert.equal(streamed, 'orbit-ok:mistral');
  assert.deepEqual(mock.orbit.order, ['openai', 'mistral'], 'упавшая openai пропущена');

  mock.orbit.order.length = 0;
  await P.chat(orbit, { history: [{ role: 'user', text: 'ещё' }] });
  assert.deepEqual(mock.orbit.order, ['mistral'], 'удачная модель запомнена и идёт первой');

  const chk = await P.checkModel(orbit, 'orbit');
  assert.deepEqual([chk.ok, chk.tools], [true, true]);

  mock.orbit.down = true;
  P.configureOrbit({ discoveryUrl: mock.url + '/orbit/models', chatBase: mock.url + '/orbit/openai', retries: 0 });
  const down = await P.chat(orbit, { history: [{ role: 'user', text: 'x' }] });
  assert.match(down.error, /Jarvis Free сейчас недоступен.*queue full.*подключите свой ключ/);
  mock.orbit.down = false;
});

test('noTools: сервис без инструментов получает запрос без tools', async () => {
  const h = harness(); h.history.push({ role: 'user', text: 'list' });
  mock.seen.length = 0;
  await runAgent({ provider: oa({ model: 'text-model', noTools: true }), tools: h.tools, settings: h.settings, history: h.history, emit: h.emit, ask: async () => 'once' });
  assert.equal(mock.seen[0].tools, undefined);
  assert.equal(h.history.at(-1).text, 'Привет, мир');
});


// ---------- Jarvis — запасной, быстрое завершение, close_app ----------
test('router: Jarvis Free только для простых задач; для остальных — настоящие модели', () => {
  const ok = { ok: true, tools: true, ms: 500 };
  const settings = { auto: { prefer: 'balanced', orbitForSimple: true }, providers: [
    { id: 'o', presetId: 'orbit', name: 'Jarvis Free', hasKey: false, connected: true, models: [{ id: 'orbit', check: ok }] },
    { id: 'g', presetId: 'groq', name: 'Groq', hasKey: true, connected: true, models: [{ id: 'llama-3.3-70b-versatile', check: ok }, { id: 'llama-3.1-8b-instant', check: ok }] }] };
  const top = (text) => R.rank(settings, R.classify(text))[0];
  assert.equal(top('привет').model, 'orbit', 'самое простое — Jarvis, платные лимиты не тратим');
  settings.auto.orbitForSimple = false;
  assert.notEqual(top('привет').model, 'orbit', 'по умолчанию Jarvis для простых задач не выбирается');
  settings.auto.orbitForSimple = true;
  assert.notEqual(top('создай файл notes.md').model, 'orbit');
  assert.notEqual(top('Сделай рефакторинг модуля и проанализируй баги').model, 'orbit');
  assert.ok(!R.rank(settings, R.classify('создай файл notes.md')).some((c) => c.model === 'orbit'), 'в обычных задачах Jarvis не в списке (его добавит main как запасной)');
  settings.auto.prefer = 'quality';
  assert.notEqual(top('привет').model, 'orbit');
});

test('isSimpleCommand: одношаговые «открой/закрой» и транслит', () => {
  for (const t of ['открой Opera GX', 'Закрой opera gx', 'otkroii opera gx', 'zakroii opera gx', 'open notepad', 'запусти калькулятор']) assert.equal(R.isSimpleCommand(t), true, t);
  for (const t of ['открой Opera GX и найди погоду', 'otkroi opera i naidi pogodu', 'привет', 'открой браузер, затем введи адрес', 'create file', 'open the site and then search']) assert.equal(R.isSimpleCommand(t), false, t);
});

function fakeOpenApp(tools, out = 'Started: Браузер Opera GX (shortcut). Use list_windows to confirm the window appeared.') {
  const fake = { name: 'open_app', category: 'gui', danger: false, description: 'x', schema: { type: 'object', properties: { name: { type: 'string' } } }, summarize: () => 'Test', preview: () => 'Test', run: async () => out };
  tools.list[tools.list.findIndex((t) => t.name === 'open_app')] = fake;   // подменяем настоящий (он умеет только Windows)
}
test('быстрое завершение: после успешного «open_app» второй запрос к модели не делается', async () => {
  const h = harness(); fakeOpenApp(h.tools); h.history.push({ role: 'user', text: 'open test' });
  mock.seen.length = 0;
  await runAgent({ provider: oa({ model: 'tool-model' }), tools: h.tools, settings: h.settings, history: h.history, emit: h.emit, ask: async () => 'once', fastFinish: true });
  assert.equal(mock.seen.length, 1, 'только один запрос к модели');
  assert.equal(h.history.at(-1).text, 'Запустил: Браузер Opera GX.');
  assert.ok(h.events.some((e) => e.type === 'assistant-end' && e.text === 'Запустил: Браузер Opera GX.'));

  const h2 = harness(); fakeOpenApp(h2.tools); h2.history.push({ role: 'user', text: 'open test' });
  mock.seen.length = 0;
  await runAgent({ provider: oa({ model: 'tool-model' }), tools: h2.tools, settings: h2.settings, history: h2.history, emit: h2.emit, ask: async () => 'once', fastFinish: false });
  assert.equal(mock.seen.length, 2, 'без быстрого завершения — как раньше');

  const h3 = harness(); fakeOpenApp(h3.tools, 'ERROR: application not found'); h3.history.push({ role: 'user', text: 'open test' });
  mock.seen.length = 0;
  await runAgent({ provider: oa({ model: 'tool-model' }), tools: h3.tools, settings: h3.settings, history: h3.history, emit: h3.emit, ask: async () => 'once', fastFinish: true });
  assert.equal(mock.seen.length, 2, 'при ошибке модель продолжает сама');
});

test('close_app: опасный инструмент с понятным предпросмотром; закрытие без принуждения по умолчанию', () => {
  const tools = createTools({ getSettings: () => ({ workspace: tmpdir() }), openExternal() {}, screenshot: null });
  const t = tools.find('close_app');
  assert.equal(t.danger, true);
  assert.match(t.preview({ name: 'Opera GX' }), /Закрыть программу: Opera GX[\s\S]*запрос на закрытие/);
  assert.match(t.preview({ name: 'Opera GX', force: true }), /ПРИНУДИТЕЛЬНО/);
});

test('Jarvis Free: молчащая модель не блокирует — через таймаут попытки берётся следующая, статус показывает модель', async () => {
  P.configureOrbit({ discoveryUrl: mock.url + '/orbit/models', chatBase: mock.url + '/orbit/openai', retries: 0, attemptMs: 400 });
  mock.orbit.hang = true; mock.orbit.order.length = 0;
  const statuses = [];
  const t0 = Date.now();
  const r = await P.chat({ presetId: 'orbit', kind: 'openai', baseUrl: 'x', apiKey: '', model: 'orbit' }, { history: [{ role: 'user', text: 'привет' }], onStatus: (s) => statuses.push(s) });
  mock.orbit.hang = false;
  assert.equal(r.text, 'orbit-ok:mistral'); assert.ok(Date.now() - t0 < 4000);
  assert.ok(statuses.some((s) => /«openai»/.test(s)) && statuses.some((s) => /«mistral»/.test(s)));
  P.configureOrbit({ discoveryUrl: mock.url + '/orbit/models', chatBase: mock.url + '/orbit/openai', retries: 0 });
});

// ---------- лимиты контекста: ошибка 413, сжатие истории, повторы ----------
function longHistory(turns, size) {
  const h = [{ role: 'user', text: 'найди локальный ИИ для моего ПК' }];
  for (let i = 0; i < turns; i++) {
    h.push({ role: 'assistant', text: '', toolCalls: [{ id: 'c' + i, name: 'run_command', args: JSON.stringify({ command: 'Get-CimInstance Win32_OperatingSystem ' + i }) }] });
    h.push({ role: 'tool', id: 'c' + i, name: 'run_command', text: 'вывод строки '.repeat(Math.ceil(size / 13)) });
  }
  h.push({ role: 'user', text: 'продолжай' });
  return h;
}

test('Jarvis Free: запрос всегда укладывается в лимит 16 000 символов, даже с длинной историей и всеми инструментами', async () => {
  P.configureOrbit({ discoveryUrl: mock.url + '/orbit/models', chatBase: mock.url + '/orbit/openai', retries: 0 });
  const tools = createTools({ getSettings: () => ({ workspace: tmpdir() }), openExternal() {}, screenshot: null });
  const defs = tools.list.map((t) => ({ name: t.name, description: t.description, schema: t.schema }));
  mock.orbit.sizes.length = 0; mock.orbit.order.length = 0;
  const hist = longHistory(40, 3000);
  const r = await P.chat({ presetId: 'orbit', kind: 'openai', baseUrl: 'x', apiKey: '', model: 'orbit' }, { history: hist, tools: defs, system: 'sys '.repeat(300) });
  assert.equal(r.error, '', r.error);
  assert.ok(mock.orbit.sizes.every((s) => s < 16000), 'размеры запросов: ' + mock.orbit.sizes.join(','));
  const full = JSON.stringify({ tools: defs, history: hist }).length;
  assert.ok(full > 100000, 'исходные данные были намного больше лимита (' + full + ')');
  // целостность: у каждого результата есть вызов (иначе API отклонит запрос)
});

test('агент: ошибка «слишком длинно» → история сжимается, та же модель повторяется и отвечает', async () => {
  const h = harness(); h.history.push(...longHistory(8, 1400));
  mock.seen.length = 0;
  await runAgent({ provider: oa({ model: 'toolong' }), tools: h.tools, settings: h.settings, history: h.history, emit: h.emit, ask: async () => 'once' });
  const sizes = mock.seen.filter((b) => b.model === 'toolong').map((b) => JSON.stringify(b).length);
  assert.ok(sizes.length >= 2 && sizes[0] > 9000 && sizes.at(-1) <= 9000, 'сначала длинный запрос, потом сжатый: ' + sizes);
  assert.equal(h.history.at(-1).text, 'Привет, мир');
  assert.ok(h.events.some((e) => e.type === 'status' && /сокращаю историю/.test(e.text)));
  assert.ok(!h.events.some((e) => e.type === 'error'));
});

test('агент: если сжатие не помогает — переключение на другую модель и продолжение задачи', async () => {
  const h = harness(); h.history.push(...longHistory(3, 500));
  await runAgent({
    candidates: [{ provider: oa({ model: 'always413' }), label: 'Малый контекст' }, { provider: oa({ model: 'text-model' }), label: 'Большой контекст' }],
    tools: h.tools, settings: h.settings, history: h.history, emit: h.emit, ask: async () => 'once'
  });
  assert.equal(h.history.at(-1).text, 'Привет, мир');
  assert.ok(h.events.some((e) => e.type === 'status' && /Малый контекст.*Большой контекст/.test(e.text)));
});

test('агент: временный лимит (429) — подождать и повторить, а не обрывать задачу', async () => {
  mock.hits.flaky429 = 0;
  const h = harness(); h.settings.retryBaseSec = 0.05; h.history.push({ role: 'user', text: 'привет' });
  await runAgent({ provider: oa({ model: 'flaky429' }), tools: h.tools, settings: h.settings, history: h.history, emit: h.emit, ask: async () => 'once' });
  assert.equal(h.history.at(-1).text, 'Привет, мир');
  assert.equal(h.events.filter((e) => e.type === 'status' && /повторю через/.test(e.text)).length, 2);
  assert.ok(!h.events.some((e) => e.type === 'error'));

  mock.hits.flaky429 = 0; mock.state.flakyLimit = 50;
  const h2 = harness(); h2.settings.retryRounds = 0; h2.history.push({ role: 'user', text: 'привет' });
  await runAgent({ provider: oa({ model: 'flaky429' }), tools: h2.tools, settings: h2.settings, history: h2.history, emit: h2.emit, ask: async () => 'once' });
  assert.ok(h2.events.some((e) => e.type === 'error' && /429|Rate limit/.test(e.text)), 'при retryRounds=0 ошибка сразу');
  mock.state.flakyLimit = 2;
});

test('сжатие истории не рвёт пары «вызов — результат»', () => {
  const { fitHistory, charSize } = require('../src/core/context');
  const f = fitHistory(longHistory(30, 2000), 5000);
  assert.ok(charSize(f) <= 5200);
  const calls = new Set(); let ok = true;
  for (const m of f) { if (m.role === 'assistant') (m.toolCalls || []).forEach((c) => calls.add(c.id)); if (m.role === 'tool' && !calls.has(m.id)) ok = false; }
  assert.ok(ok); assert.equal(f.at(-1).text, 'продолжай'); assert.equal(f[0].role, 'user');
});

test('уровень рассуждения и температура попадают в запрос только для подходящих моделей; отвергнутый параметр убирается сам', async () => {
  mock.seen.length = 0;
  await P.chat(oa({ model: 'text-model' }), { history: [{ role: 'user', text: 'x' }], reasoning: 'low', temperature: 0.3 });
  assert.equal(mock.seen.at(-1).reasoning_effort, undefined, 'обычной модели не шлём reasoning');
  assert.equal(mock.seen.at(-1).temperature, 0.3);
  await P.chat(oa({ model: 'gpt-5-mini' }), { history: [{ role: 'user', text: 'x' }], reasoning: 'high' });
  assert.equal(mock.seen.at(-1).reasoning_effort, 'high');
  await P.chat(oa({ model: 'gemini-2.5-flash' }), { history: [{ role: 'user', text: 'x' }], reasoning: 'off' });
  assert.equal(mock.seen.at(-1).reasoning_effort, 'none');
  await P.chat(oa({ model: 'o3-mini', baseUrl: mock.url + '/v1' }), { history: [{ role: 'user', text: 'x' }], reasoning: 'medium', stream: false });
  assert.equal(mock.seen.at(-1).reasoning_effort, 'medium');
});


test('Jarvis Free: второй бесплатный источник (OpenCode Zen, ключ public) подхватывается, платные модели не берутся', async () => {
  const flaky = { id: 'pollinations', label: 'Pollinations', discoveryUrl: mock.url + '/orbit/models', chatBase: mock.url + '/orbit/openai', apiKey: '', maxChars: 14500, maxModels: 1, prefer: ['openai'], defaults: ['openai'] };   // 'openai' в моке всегда падает
  const zen = { id: 'zen', label: 'OpenCode Zen', discoveryUrl: mock.url + '/zenmock/models', chatBase: mock.url + '/zenmock', apiKey: 'public', maxChars: 120000, maxModels: 3, prefer: [], defaults: [], only: /-free$/ };
  P.configureOrbit({ upstreams: [flaky, zen], retries: 0, attemptMs: 2000 });
  mock.seen.length = 0;
  const st = [];
  const r = await P.chat({ presetId: 'orbit', kind: 'openai', baseUrl: 'x', apiKey: '', model: 'orbit' }, { history: [{ role: 'user', text: 'привет' }], onStatus: (s) => st.push(s) });
  assert.equal(r.error, ''); assert.match(r.text, /^zen-ok:/);
  const zenCalls = mock.seen.filter((x) => x.zen);
  assert.ok(zenCalls.length >= 1 && zenCalls.every((c) => c.auth === 'Bearer public' && /-free$/.test(c.model)), 'только бесплатные модели и ключ public');
  assert.ok(st.some((s) => /Pollinations/.test(s)) && st.some((s) => /OpenCode Zen/.test(s)));
  P.configureOrbit({ discoveryUrl: mock.url + '/orbit/models', chatBase: mock.url + '/orbit/openai', retries: 0 });
});

test('навыки: подбор под задачу, лишние не попадают в запрос', () => {
  const sk = require('../src/core/skills');
  const mk = (name, description) => ({ id: name, name, description });
  const many = [mk('pdf-forms', 'Fill and create PDF forms, extract text from PDF files'), mk('excel-report', 'Build Excel spreadsheets and charts from data'),
    mk('git-flow', 'Branching, commits and pull requests with git'), mk('презентации', 'Создание презентаций и слайдов для докладов'), ...Array.from({ length: 14 }, (_, i) => mk('misc-' + i, 'unrelated helper number ' + i))];
  assert.equal(sk.rankSkills(many, 'заполни форму в PDF файле')[0].skill.name, 'pdf-forms');
  assert.equal(sk.rankSkills(many, 'сделай презентацию к докладу')[0].skill.name, 'презентации');
  const p = sk.skillsPrompt(many, 'create excel chart from data');
  assert.match(p, /excel-report/); assert.doesNotMatch(p, /misc-3/); assert.match(p, /find_skills/);
  assert.match(sk.skillsPrompt(many.slice(0, 3), ''), /git-flow/);
  const a = sk.skillsPrompt(many, 'git', true); assert.match(a, /find_skills/); assert.doesNotMatch(a, /git-flow/);            // мало навыков — показываем все
});
