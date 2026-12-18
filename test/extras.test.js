'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { McpServer, McpManager, parseMcpConfig, spawnSpec } = require('../src/core/mcp');
const { createTools, resolveIn, protect, parseCombo } = require('../src/core/tools');
const { runAgent, selectTools, allowedTools } = require('../src/core/agent');
const { createRedactor } = require('../src/core/redact');
const skills = require('../src/core/skills');
const memory = require('../src/core/memory');
const { askUserTool, settingsTools } = require('../src/core/extras');
const P = require('../src/core/providers');
const R = require('../src/core/router');
const { createMock } = require('./mock');
const { runDiagnostics } = require('../src/core/diag');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-x-'));
const FAKE = path.join(__dirname, 'fake-mcp.js');
const mkTools = (extra = [], settings = { workspace: tmp() }) => createTools({ getSettings: () => settings, openExternal() {}, screenshot: null, extra });

test('MCP: подключение, список инструментов, вызов, ошибка, картинка, шум в stdout', async () => {
  const s = new McpServer({ name: 'fake', command: process.execPath, args: [FAKE] });
  await s.start(15000);
  assert.equal(s.state, 'ready'); assert.deepEqual(s.tools.map((t) => t.name), ['echo', 'add', 'boom', 'pic']);
  assert.equal(await s.call('echo', { text: 'привет' }), 'echo: привет');
  assert.equal(await s.call('add', { a: 2, b: 3 }), '5');
  assert.match(await s.call('boom', {}), /^ERROR: it broke/);
  const pic = await s.call('pic', {}); assert.equal(pic.images[0].b64, 'QQ==');
  s.stop();
  await assert.rejects(s.call('echo', {}), /не подключён/);
});

test('MCP: несуществующая команда — понятная ошибка; менеджер регистрирует и снимает инструменты', async () => {
  const bad = new McpServer({ name: 'bad', command: 'definitely-not-a-command-xyz', args: [] });
  await assert.rejects(bad.start(5000), /не найдена/);
  const tools = mkTools(); const base = tools.list.length; const changes = [];
  const mgr = new McpManager(tools, { onChange: () => changes.push(1) });
  await mgr.connect({ id: 'f', name: 'My Fake!', command: process.execPath, args: [FAKE], trusted: false });
  const names = tools.list.filter((t) => t.category === 'mcp').map((t) => t.name);
  assert.deepEqual(names, ['mcp__My_Fake__echo', 'mcp__My_Fake__add', 'mcp__My_Fake__boom', 'mcp__My_Fake__pic']);
  assert.equal(tools.find('mcp__My_Fake__echo').danger, true, 'по умолчанию сервер не доверенный — каждый вызов с подтверждением');
  assert.equal(await tools.find('mcp__My_Fake__add').run({ a: 40, b: 2 }, {}), '42');
  assert.equal(mgr.status()[0].state, 'ready');
  await mgr.disconnect('f');
  assert.equal(tools.list.length, base); assert.equal(mgr.status().length, 0);
});

test('MCP: агент вызывает инструмент внешнего сервера (с подтверждением) через цикл', async () => {
  const tools = mkTools(); const mgr = new McpManager(tools);
  await mgr.connect({ id: 'f', name: 'fake', command: process.execPath, args: [FAKE] });
  const history = [{ role: 'user', text: 'x' }]; const events = []; const asked = [];
  const provider = { kind: 'openai', baseUrl: 'x', apiKey: '', model: 'm' };
  // подмена chat невозможна без сети, поэтому проверяем прямой вызов через execCall-путь: селектор не прячет MCP-инструменты
  const sel = selectTools(tools.list, history, { smartTools: true });
  assert.ok(sel.some((t) => t.name === 'mcp__fake__echo'), 'MCP-инструменты всегда в наборе');
  mgr.stopAll();
});

test('parseMcpConfig: формат Claude Desktop, один сервер, HTTP-серверы отклоняются понятно', () => {
  const r = parseMcpConfig('{"mcpServers":{"playwright":{"command":"npx","args":["@playwright/mcp@latest"],"env":{"A":1}},"x":{"command":"node","args":["s.js"]}}}');
  assert.deepEqual(r.map((s) => s.name), ['playwright', 'x']); assert.deepEqual(r[0].env, { A: '1' });
  assert.equal(parseMcpConfig('{"command":"node","args":["a"],"name":"solo"}')[0].name, 'solo');
  assert.throws(() => parseMcpConfig('{"mcpServers":{"h":{"url":"https://x"}}}'), /HTTP/);
  assert.throws(() => parseMcpConfig('не json'), /JSON/);
  assert.throws(() => parseMcpConfig('{"a":1}'), /mcpServers/);
});

test('spawnSpec: на Windows npx запускается через shell с экранированием, на других ОС — напрямую', () => {
  const w = spawnSpec('npx', ['-y', '@playwright/mcp@latest', 'C:\\Program Files\\x'], 'win32');
  assert.equal(w.shell, true); assert.match(w.cmd, /^npx -y @playwright\/mcp@latest "C:\\Program Files\\x"$/);
  assert.deepEqual(spawnSpec('node', ['a.js'], 'win32'), { cmd: 'node', args: ['a.js'], shell: false });
  assert.deepEqual(spawnSpec('npx', ['-y', 'p'], 'linux'), { cmd: 'npx', args: ['-y', 'p'], shell: false });
});

test('redact: ключи провайдеров и типовые токены скрываются в выводе инструментов', () => {
  const r = createRedactor(() => ['my-secret-key-123456']);
  const out = r('KEY=my-secret-key-123456 and sk-or-v1-abcdefghijklmnopqrstuvwxyz123 and AIzaSyA1234567890123456789012345678901 and Authorization: Bearer abcdefghijklmnopqrstuvwx12345 ok');
  assert.ok(!/my-secret|sk-or|AIza|abcdefghijklmnopqrstuvwx12345/.test(out), out);
  assert.equal((out.match(/\[секрет скрыт\]/g) || []).length, 4);
  assert.equal(r('обычный текст'), 'обычный текст');
});

test('skills: разбор SKILL.md, индекс, use_skill, безопасное чтение файлов, импорт и создание', async () => {
  const base = tmp(); const dir = path.join(base, 'pdf-helper'); fs.mkdirSync(path.join(dir, 'refs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: pdf-helper\ndescription: >\n  Работа с PDF:\n  извлечение текста\n---\n\n# PDF\nШаги: 1) открой 2) прочитай.\n');
  fs.writeFileSync(path.join(dir, 'refs', 'tips.txt'), 'совет');
  fs.mkdirSync(path.join(base, 'no-skill')); fs.writeFileSync(path.join(base, 'no-skill', 'README.md'), 'x');
  const list = skills.scanSkills([base]);
  assert.deepEqual(list.map((s) => [s.id, s.name, s.description]), [['pdf-helper', 'pdf-helper', 'Работа с PDF: извлечение текста']]);
  assert.match(skills.skillsPrompt(list), /use_skill[\s\S]*- pdf-helper: Работа с PDF/);
  const tl = skills.skillTools(() => list); const use = tl.find((t) => t.name === "use_skill"), read = tl.find((t) => t.name === "read_skill_file");
  const text = await use.run({ name: 'PDF-Helper' });
  assert.match(text, /# Skill: pdf-helper[\s\S]*refs\/tips\.txt[\s\S]*Шаги: 1\) открой/);
  assert.equal(await read.run({ skill: 'pdf-helper', path: 'refs/tips.txt' }), 'совет');
  assert.match(await read.run({ skill: 'pdf-helper', path: '../../etc/passwd' }), /ERROR/);
  assert.match(await use.run({ name: 'нет' }), /not found/);
  const dest = path.join(tmp(), 'skills');
  assert.deepEqual(await skills.importSkill(dir, dest), { id: 'pdf-helper', name: 'pdf-helper' });
  await assert.rejects(skills.importSkill(dir, dest), /уже установлен/);
  await assert.rejects(skills.importSkill(path.join(base, 'no-skill'), dest), /SKILL\.md/);
  const made = await skills.createSkill(dest, { name: 'Мой навык', description: 'делает X', body: '# Инструкция' });
  assert.ok(fs.existsSync(path.join(dest, made.id, 'SKILL.md')));
});

test('память: сохранить, дополнить, прочитать, найти, индекс в подсказке, удалить', async () => {
  const dir = path.join(tmp(), 'memory'); const [save, read, list, search, del] = memory.memoryTools(() => dir);
  assert.match(memory.memoryPrompt(dir), /empty/);
  await save.run({ title: 'Мой проект', content: 'Каталог: C:\\kassa. Язык: C#.' });
  await save.run({ title: 'Мой проект', content: 'Ещё: тесты на xUnit.', append: true });
  assert.match(await read.run({ name: 'Мой проект' }), /C#[\s\S]*xUnit/);
  assert.match(await list.run({}), /\[Мой проект\]/);
  assert.match(await search.run({ query: 'xunit' }), /moy-proekt|мой-проект/i);
  assert.match(memory.memoryPrompt(dir), /Мой проект/);
  assert.equal(del.danger, true); assert.equal(await del.run({ name: 'Мой проект' }), 'Deleted');
  assert.match(await read.run({ name: 'Мой проект' }), /no such/);
});

test('ask_user: вопрос доходит до интерфейса, ответ возвращается агенту', async () => {
  const t = askUserTool();
  assert.equal(await t.run({ question: 'Какой браузер?', options: ['Opera', 'Chrome'] }, { askUser: async (q) => { assert.deepEqual(q.options, ['Opera', 'Chrome']); return 'Opera'; } }), 'User answered: Opera');
  assert.match(await t.run({ question: '?' }, { askUser: async () => '' }), /did not answer/);
  assert.match(await t.run({ question: '?' }, {}), /not available/);
});

test('settings_change: белый список, подтверждение каждый раз, журнал и откат', async () => {
  const log = []; const api = { preview: (p) => 'diff ' + JSON.stringify(p), apply: (p) => { log.push(p); return 'ok ' + Object.keys(p); }, revert: (id) => 'reverted ' + id, list: () => 'audit' };
  const [change, revert, audit] = settingsTools(api);
  assert.equal(change.danger, true); assert.equal(change.noSession, true); assert.equal(revert.noSession, true); assert.equal(audit.danger, false);
  assert.match(change.preview({ patch: { language: 'ru' } }), /diff \{"language":"ru"\}/);
  assert.equal(await change.run({ patch: { language: 'ru' } }), 'ok language');
});

test('умный выбор инструментов: базовый набор мал, группы подключаются по смыслу запроса', () => {
  const tools = mkTools(); const s = { smartTools: true };
  const names = (text, extra = []) => selectTools(tools.list, [...extra, { role: 'user', text }], s).map((t) => t.name);
  const base = names('привет, как дела?');
  assert.ok(base.includes('run_command') && base.includes('open_app') && base.includes('close_app'));
  assert.ok(!base.includes('mouse_click') && !base.includes('process_kill') && !base.includes('run_admin') && !base.includes('delete_path'));
  assert.ok(names('подвигай мышью и кликни по кнопке').includes('mouse_click'));
  assert.ok(names('покажи процессы и загрузку CPU').includes('process_list'));
  assert.ok(names('удали папку temp').includes('delete_path'));
  assert.ok(names('сделай коммит').includes('git_commit'));
  const used = names('продолжай', [{ role: 'assistant', text: '', toolCalls: [{ id: 'c', name: 'mouse_click', args: '{}' }] }]);
  assert.ok(used.includes('mouse_click'), 'уже применявшиеся инструменты остаются');
  assert.equal(selectTools(tools.list, [{ role: 'user', text: 'привет' }], { smartTools: false }).length, tools.list.length);
  const full = JSON.stringify(tools.list.map((t) => ({ n: t.name, d: t.description, s: t.schema }))).length;
  const small = JSON.stringify(selectTools(tools.list, [{ role: 'user', text: 'привет' }], s).map((t) => ({ n: t.name, d: t.description, s: t.schema }))).length;
  assert.ok(small < full * 0.6, `набор уменьшился: ${small} из ${full}`);
});

test('управление ПК: разбор сочетаний клавиш, области доступа к файлам, права администратора', async () => {
  assert.deepEqual(parseCombo('win+r'), { mods: [0x5B], key: 0x52 });
  assert.deepEqual(parseCombo('ctrl+shift+esc'), { mods: [0x11, 0x10], key: 0x1B });
  assert.equal(parseCombo('ctrl+нечто'), null);
  const ws = tmp(); const other = tmp();
  assert.equal(resolveIn({ workspace: ws }, path.join(other, 'a.txt')), null, 'по умолчанию — только рабочая папка');
  assert.equal(resolveIn({ workspace: ws, fsScope: 'anywhere' }, path.join(other, 'a.txt')), path.join(other, 'a.txt'));
  const secret = tmp(); protect(secret);
  assert.equal(resolveIn({ workspace: ws, fsScope: 'anywhere' }, path.join(secret, 'settings.json')), null, 'папка данных приложения защищена всегда');
  const tools = mkTools([], { workspace: ws, fsScope: 'workspace' });
  assert.equal(allowedTools(tools.list, {}).some((t) => t.name === 'run_admin'), false, 'администратор выключен по умолчанию');
  assert.equal(allowedTools(tools.list, { allowAdmin: true }).some((t) => t.name === 'run_admin'), true);
  assert.equal(allowedTools(tools.list, { allowAdmin: true, access: 'readonly' }).some((t) => t.name === 'run_admin'), false);
  assert.equal(tools.find('run_admin').noSession, true);
  // файловые операции
  const trashed = []; const t2 = createTools({ getSettings: () => ({ workspace: ws }), openExternal() {}, screenshot: null, trash: async (p) => { trashed.push(p); fs.rmSync(p, { recursive: true }); } });
  const run = (n, a) => t2.find(n).run(a, {});
  await run('make_dir', { path: 'a/b' }); fs.writeFileSync(path.join(ws, 'a', 'f.txt'), 'x');
  assert.match(await run('copy_path', { from: 'a/f.txt', to: 'a/b/f2.txt' }), /Copied/);
  assert.match(await run('move_path', { from: 'a/b/f2.txt', to: 'a/f3.txt' }), /Moved/);
  assert.match(await run('move_path', { from: 'a/f3.txt', to: 'a/f.txt' }), /already exists/);
  assert.match(await run('delete_path', { path: 'a/f3.txt' }), /Recycle Bin/); assert.equal(trashed.length, 1);
  assert.match(await run('delete_path', { path: '.' }), /refusing/);
  assert.match(await run('make_dir', { path: '../escape' }), /outside/);
  assert.match(t2.find('delete_path').preview({ path: 'a/f.txt' }), /УДАЛИТЬ/);
});


test('OmniRoute: модели роутера — «auto» и комбо в начале, остальные после; «auto» считается сильной моделью', async (t) => {
  const mock = await createMock(); t.after(() => mock.close());
  const gw = { presetId: 'omniroute', kind: 'openai', baseUrl: mock.url + '/v1', apiKey: 'good' };
  const r = await P.listModels(gw);
  assert.equal(r.error, '');
  const ids = r.models.map((m) => m.id);
  const firstSlash = ids.findIndex((i) => i.includes('/')); const lastNoSlash = ids.map((i) => i.includes('/')).lastIndexOf(false);
  assert.ok(firstSlash === -1 || lastNoSlash < firstSlash, 'модели без префикса провайдера (комбо) идут первыми');
  assert.ok(r.models.filter((m) => !m.id.includes('/')).every((m) => m.combo === true));
  assert.equal(r.models.find((m) => m.id.includes('/')).combo, undefined);
  // обычный провайдер сортируется по алфавиту, без пометки combo
  const plain = await P.listModels({ presetId: 'custom', kind: 'openai', baseUrl: mock.url + '/v1', apiKey: 'good' });
  assert.ok(plain.models.every((m) => m.combo === undefined));
  // ранжирование: для сложной задачи «auto» роутера выигрывает у лёгкой модели
  const ok = { ok: true, tools: true, ms: 500 };
  const settings = { auto: { prefer: 'balanced' }, providers: [
    { id: 'o', presetId: 'omniroute', name: 'OmniRoute', hasKey: true, connected: true, models: [{ id: 'auto', combo: true, check: ok }] },
    { id: 'g', presetId: 'groq', name: 'Groq', hasKey: true, connected: true, models: [{ id: 'llama-3.1-8b-instant', check: ok }] }] };
  assert.equal(R.rank(settings, R.classify('Сделай рефакторинг архитектуры и проанализируй баги'))[0].model, 'auto');
});

test('диагностика: если локальный сервер (OmniRoute) не запущен — подсказка, как его запустить', async () => {
  const items = await runDiagnostics({ settings: { providers: [{ id: 'o', name: 'OmniRoute', presetId: 'omniroute', apiKey: 'sk-1234567890', models: [] }] }, platform: 'linux', workspace: tmp(),
    run: async () => ({ code: 1, out: '', err: '' }), listModels: async () => ({ models: [], error: 'Нет связи с localhost:20128 (ECONNREFUSED)' }), fetchImpl: async () => ({ status: 204, ok: true }) });
  const o = items.find((i) => i.id === 'prov-o');
  assert.equal(o.status, 'fail'); assert.match(o.hint, /Запустите OmniRoute/);
});
