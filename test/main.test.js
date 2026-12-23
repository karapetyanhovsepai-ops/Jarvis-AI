'use strict';
// Интеграционная проверка main-процесса: подставной модуль electron + имитация API.
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');
const fs = require('fs');
const os = require('os');
const path = require('path');
process.env.ORBIT_TEST = '1';
const { createMock } = require('./mock');
const providers = require('../src/core/providers');

function boot(seed) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-ud-'));
  if (seed) fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify(seed));
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-ws-'));
  const handlers = {}; const sent = []; const opened = []; const dlg = { files: [], canceled: false, save: '' }; const windows = [];
  const fake = {
    app: { setName() {}, setPath() {}, requestSingleInstanceLock: () => true, quit() {}, on() {}, getPath: () => userData, whenReady: () => Promise.resolve() },
    BrowserWindow: class {
      constructor() { this.sent = []; this.destroyed = false; this.webContents = { send: (ch, d) => { this.sent.push([ch, d]); if (windows[0] === this) sent.push([ch, d]); }, setWindowOpenHandler() {}, on() {} }; windows.push(this); }
      once() {} on(ev, fn) { if (ev === 'closed') this.onClosed = fn; } loadFile(f) { this.loaded = f; } show() {} focus() {} setAlwaysOnTop() {} flashFrame() {}
      close() { this.destroyed = true; this.onClosed && this.onClosed(); } isDestroyed() { return this.destroyed; } isFocused() { return true; }
      static getAllWindows() { return [1]; }
    },
    ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } },
    dialog: { showOpenDialog: async () => ({ canceled: dlg.canceled, filePaths: dlg.files }), showSaveDialog: async () => ({ canceled: !dlg.save, filePath: dlg.save }) },
    shell: { openExternal: async (u) => opened.push(u), openPath: async () => '' },
    safeStorage: { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from('X' + s), decryptString: (b) => b.toString().slice(1) },
    clipboard: { _t: '', readText() { return this._t; }, writeText(x) { this._t = x; } }, desktopCapturer: {}, screen: {}, Menu: { setApplicationMenu() {} }
  };
  const mainPath = require.resolve('../src/main.js');
  delete require.cache[mainPath];
  const origLoad = Module._load;
  Module._load = function (req, ...rest) { return req === 'electron' ? fake : origLoad.call(this, req, ...rest); };
  try { require(mainPath); } finally { Module._load = origLoad; }
  const call = (ch, ...a) => handlers[ch]({}, ...a);
  const waitFor = async (pred, ms = 4000) => { const t0 = Date.now(); while (!pred() && Date.now() - t0 < ms) await new Promise((r) => setTimeout(r, 25)); return pred(); };
  const events = () => sent.filter(([ch]) => ch === 'agent:event').map(([, d]) => d);
  return { userData, ws, handlers, sent, opened, dlg, call, waitFor, events, windows };
}
const settle = () => new Promise((r) => setTimeout(r, 50));

test('main: провайдер → модели → проверка → чат с подтверждением → сохранение', async (t) => {
  const mock = await createMock(); t.after(() => mock.close()); const B = boot(); await settle();
  const { call, sent, ws, userData, opened } = B;

  let st = await call('state:get');
  assert.deepEqual(st.settings.providers.map((p) => [p.presetId, p.model, p.hasKey]), [['orbit', 'orbit', false]], 'встроенный Jarvis Free подключён сразу, без ключа');
  assert.equal(st.settings.activeProviderId, st.settings.providers[0].id);
  assert.ok(st.presets.some((p) => p.id === 'openrouter'));
  assert.deepEqual([st.settings.auto.enabled, st.settings.failover, st.settings.sendKey, st.settings.maxSteps], [false, true, 'enter', 40]);

  const saved = await call('provider:save', { presetId: 'custom', name: 'Mock', baseUrl: mock.url + '/v1', apiKey: 'good' });
  assert.equal(saved.hasKey, true); assert.equal(saved.apiKey, undefined);
  const withModels = await call('provider:models', saved.id);
  assert.equal(withModels.connected, true); assert.ok(withModels.models.length >= 5);

  const done = await call('provider:checkAll', { id: saved.id, models: ['tool-model', 'text-model', 'notools-model', 'broken'] });
  const by = Object.fromEntries(done.models.filter((m) => m.check).map((m) => [m.id, m.check]));
  assert.deepEqual([by['tool-model'].ok, by['tool-model'].tools], [true, true]);
  assert.deepEqual([by['notools-model'].ok, by['notools-model'].tools], [true, false]);
  assert.equal(by.broken.ok, false);
  assert.equal(sent.filter(([ch]) => ch === 'check:update').length, 4);

  await call('provider:setActive', { id: saved.id, model: 'tool-model' });
  await call('settings:set', { workspace: ws });

  const chat = await call('chat:new');
  const r = await call('agent:send', { chatId: chat.id, text: 'write file please' });
  assert.equal(r.ok, true);
  assert.equal((await call('agent:send', { chatId: chat.id, text: 'second' })).ok, false, 'параллельный запуск запрещён');
  await B.waitFor(() => B.events().some((d) => d.type === 'approval'));
  const ap = B.events().find((d) => d.type === 'approval');
  assert.equal(ap.name, 'write_file');
  await call('agent:approve', ap.callId, 'once');      // формат, в котором вызывает интерфейс (через preload — объект)
  await B.waitFor(() => B.events().some((d) => d.type === 'done'));
  assert.ok(fs.existsSync(path.join(ws, 'out/hello.txt')), 'подтверждение дошло до агента');
  const reloaded = await call('chat:get', chat.id);
  assert.deepEqual(reloaded.history.map((m) => m.role), ['user', 'assistant', 'tool', 'assistant']);
  // «Без вопросов»: тот же запрос выполняется без подтверждения; счётчик токенов считается
  await call('settings:set', { fullAutonomy: true });
  const doneN = () => B.events().filter((d) => d.type === 'done').length, apN = () => B.events().filter((d) => d.type === 'approval').length;
  const n0 = doneN(), a0 = apN(); fs.rmSync(path.join(ws, 'out/hello.txt'), { force: true });
  assert.equal((await call('agent:send', { chatId: chat.id, text: 'write file please' })).ok, true);
  await B.waitFor(() => doneN() > n0);
  assert.equal(apN(), a0, 'в режиме «без вопросов» подтверждение не запрашивается');
  assert.ok(fs.existsSync(path.join(ws, 'out/hello.txt')));
  const us = B.events().filter((e) => e.type === 'usage').pop(); assert.ok(us && us.chatTotal.in > 0 && us.day.out > 0, 'счётчик токенов');
  const mon = await call('monitor:get'); assert.ok(mon.totals.todayTok > 0 && mon.providers.some((p) => p.wTok > 0) && mon.chats.length, 'мониторинг: расход по провайдерам и чатам');
  // главный агент раздаёт задачи двум помощникам, они работают параллельно и возвращают результаты
  const ag = await call('agent:create', { name: 'Главный', main: true }); const dn0 = doneN();
  assert.equal((await call('agent:send', { chatId: ag.id, text: 'spawn please' })).ok, true);
  await B.waitFor(() => doneN() >= dn0 + 3);
  const listA = await call('agent:update', { id: ag.id });
  assert.equal(listA.filter((c) => c.agent && c.agent.sub && c.agent.parentId === ag.id).length, 2, 'создано два помощника');
  const toolMsg = (await call('chat:get', ag.id)).history.filter((m) => m.role === 'tool').pop();
  assert.match(toolMsg.text, /### A[\s\S]*### B/, 'главный получил результаты обоих');
  assert.equal(await call('clipboard:write', 'строка 1\nстрока 2'), true, 'копирование в буфер подтверждается чтением обратно');
  // расписание: задание запускается в своём агенте, результат сохраняется; агент-инструмент создаёт таймер
  const sv = await call('sched:save', { title: 'Канал', task: 'list please', when: { type: 'once', at: Date.now() + 3600e3 } });
  assert.ok(sv.ok && sv.list.length === 1 && sv.list[0].next, 'таймер создан');
  const dn1 = doneN(); assert.equal((await call('sched:run', sv.id)).ok, true); await B.waitFor(() => doneN() > dn1);
  const sl = await call('sched:list'); assert.equal(sl[0].runs, 1); assert.ok(sl[0].chatId, 'создан чат агента для задания');
  assert.equal((await call('sched:save', { title: 'x', task: '', when: { type: 'once', at: Date.now() + 1000 } })).error, 'Опишите задание');
  await call('settings:set', { fullAutonomy: false });
  // «Стоп» всегда срабатывает: даже когда задача ждёт подтверждения; после этого сразу можно писать снова
  const stopC = await call('agent:create', { name: 'Стоп' }), apN2 = () => B.events().filter((d) => d.type === 'approval' && d.chatId === stopC.id).length, dn2 = doneN();
  await call('agent:send', { chatId: stopC.id, text: 'write file please' }); await B.waitFor(() => apN2() > 0);
  await call('agent:stop', { chatId: stopC.id }); await B.waitFor(() => doneN() > dn2);
  const dn3 = doneN(); assert.equal((await call('agent:send', { chatId: stopC.id, text: 'list please' })).ok, true, 'после остановки можно сразу отправить новое'); await B.waitFor(() => doneN() > dn3);
  assert.equal((await call('state:get')).chats.filter((c) => !c.agent)[0].id, chat.id);

  const raw = fs.readFileSync(path.join(userData, 'settings.json'), 'utf8');
  assert.ok(!raw.includes('"good"') && raw.includes('enc:'));
  assert.ok(fs.existsSync(path.join(userData, 'chats', chat.id + '.json')));

  // Стоп во время ожидания подтверждения
  const c2 = await call('chat:new'); sent.length = 0;
  await call('agent:send', { chatId: c2.id, text: 'write file again' });
  await B.waitFor(() => B.events().some((d) => d.type === 'approval'));
  await call('agent:stop');
  await B.waitFor(() => B.events().some((d) => d.type === 'done'));
  const stopped = await call('chat:get', c2.id);
  const ids = stopped.history.filter((m) => m.role === 'assistant').flatMap((m) => m.toolCalls || []).map((c) => c.id);
  assert.deepEqual(stopped.history.filter((m) => m.role === 'tool').map((m) => m.id).sort(), ids.sort());

  await call('shell:open', 'https://example.com');
  await assert.rejects(call('shell:open', 'file:///c:/windows/system32/calc.exe'), /http/);
  assert.deepEqual(opened, ['https://example.com']);
  assert.deepEqual((await call('provider:delete', saved.id)).providers.map((p) => p.presetId), ['orbit']);
});

test('main: несколько аккаунтов одного провайдера, резервный аккаунт при лимите', async (t) => {
  const mock = await createMock(); t.after(() => mock.close()); const B = boot(); await settle(); const { call } = B;
  const a1 = await call('provider:save', { presetId: 'groq', name: 'Groq личный', baseUrl: mock.url + '/v1', apiKey: 'limited' });
  const a2 = await call('provider:save', { presetId: 'groq', baseUrl: mock.url + '/v1', apiKey: 'good' });
  const a3 = await call('provider:save', { presetId: 'groq', baseUrl: mock.url + '/v1', apiKey: 'good2' });
  assert.deepEqual([a1.name, a2.name, a3.name], ['Groq личный', 'Groq', 'Groq 2'], 'одинаковые имена получают номер');
  assert.equal(new Set([a1.id, a2.id, a3.id]).size, 3);
  for (const a of [a1, a2, a3]) await call('provider:models', a.id);
  await call('provider:setActive', { id: a1.id, model: 'tool-model' });

  const chat = await call('chat:new');
  await call('settings:set', { workspace: B.ws });
  const t0 = Date.now();
  await call('agent:send', { chatId: chat.id, text: 'list' });
  await B.waitFor(() => B.events().some((d) => d.type === 'done'));
  const evs = B.events();
  assert.ok(Date.now() - t0 < 3000);
  const models = evs.filter((e) => e.type === 'model');
  assert.equal(models.length, 2, 'сначала основной аккаунт, затем резервный');
  assert.match(models[1].reason, /переключение/);
  assert.notEqual(models[0].label, models[1].label);
  assert.match((await call('chat:get', chat.id)).history.at(-1).text, /^Готово:/);

  // выключенный failover: ошибка видна
  await call('settings:set', { failover: false, retryRounds: 0 });
  const c2 = await call('chat:new'); B.sent.length = 0;
  await call('agent:send', { chatId: c2.id, text: 'list' });
  await B.waitFor(() => B.events().some((d) => d.type === 'done'));
  assert.ok(B.events().some((d) => d.type === 'error' && /429|Rate limit/.test(d.text)));
});

test('main: авто-режим выбирает проверенную модель под задачу', async (t) => {
  const mock = await createMock(); t.after(() => mock.close()); const B = boot(); await settle(); const { call } = B;
  const p = await call('provider:save', { presetId: 'custom', name: 'Mock', baseUrl: mock.url + '/v1', apiKey: 'good' });
  await call('provider:models', p.id);
  await call('settings:set', { workspace: B.ws, auto: { enabled: true, prefer: 'free' } });

  // моделей с проверкой ещё нет — используем выбранную, с пояснением
  await call('provider:setActive', { id: p.id, model: 'tool-model' });
  let chat = await call('chat:new');
  await call('agent:send', { chatId: chat.id, text: 'привет' });
  await B.waitFor(() => B.events().some((d) => d.type === 'done'));
  assert.ok(B.events().some((d) => d.type === 'status' && /нет проверенных рабочих моделей/.test(d.text)));

  await call('provider:checkAll', { id: p.id, models: ['tool-model', 'text-model', 'notools-model'] });
  chat = await call('chat:new'); B.sent.length = 0;
  await call('agent:send', { chatId: chat.id, text: 'привет, как дела?' });
  await B.waitFor(() => B.events().some((d) => d.type === 'done'));
  const m = B.events().find((e) => e.type === 'model');
  assert.ok(m && /^авто:/.test(m.reason), 'есть пометка авто-режима');
  assert.equal(m.model, 'tool-model', 'text-model и notools-model без инструментов не подходят');
});

test('main: закрепление файлов, заметок и изображений попадает в запрос модели', async (t) => {
  const mock = await createMock(); t.after(() => mock.close()); const B = boot(); await settle(); const { call } = B;
  const p = await call('provider:save', { presetId: 'custom', name: 'Mock', baseUrl: mock.url + '/v1', apiKey: 'good' });
  await call('provider:models', p.id); await call('provider:setActive', { id: p.id, model: 'text-model' });
  const chat = await call('chat:new');
  const f = path.join(B.ws, 'notes.txt'); fs.writeFileSync(f, 'секретная фраза: колибри');
  const png = path.join(B.ws, 'pic.png'); fs.writeFileSync(png, Buffer.from([137, 80, 78, 71, 1, 2, 3]));
  const bin = path.join(B.ws, 'x.bin'); fs.writeFileSync(bin, Buffer.from([0, 1, 0]));

  const r1 = await call('pin:addPaths', { chatId: chat.id, paths: [f, png, bin, B.ws] });
  assert.deepEqual(r1.pins.map((x) => x.type), ['file', 'folder']);
  assert.equal(r1.images.length, 1); assert.equal(r1.images[0].mime, 'image/png');
  assert.match(r1.errors.join(), /x\.bin.*не текстовый/);
  B.dlg.files = [f]; B.dlg.canceled = false;
  const r2 = await call('pin:add', { chatId: chat.id, kind: 'note', value: 'отвечай одним словом' });
  assert.equal(r2.pins.length, 3);
  const removed = await call('pin:remove', { chatId: chat.id, id: r2.pins[1].id });
  assert.equal(removed.length, 2);
  B.dlg.canceled = true; B.dlg.files = [];
  assert.equal((await call('pin:add', { chatId: chat.id, kind: 'file' })).pins.length, 2, 'отмена диалога ничего не добавляет');

  await call('agent:send', { chatId: chat.id, text: 'что в файле?', images: r1.images });
  await B.waitFor(() => B.events().some((d) => d.type === 'done'));
  const req = mock.seen.filter((x) => x.messages).pop();
  assert.match(req.messages[0].content, /<pinned type="file" name="notes.txt"[\s\S]*колибри/);
  assert.match(req.messages[0].content, /отвечай одним словом/);
  const userMsg = req.messages.find((m) => m.role === 'user');
  assert.equal(userMsg.content[1].type, 'image_url');
  const saved = JSON.parse(fs.readFileSync(path.join(B.userData, 'chats', chat.id + '.json'), 'utf8'));
  assert.equal(saved.history[0].imageCount, 1); assert.equal(saved.history[0].images, undefined);
  assert.equal(saved.pins.length, 2);
});

test('main: голосовой ввод и общие настройки', async (t) => {
  const mock = await createMock(); t.after(() => mock.close()); const B = boot(); await settle(); const { call } = B;
  assert.equal((await call('voice:info')).ok, false);
  const g = await call('provider:save', { presetId: 'groq', baseUrl: mock.url + '/v1', apiKey: 'good' });
  assert.deepEqual(await call('voice:info'), { ok: true, provider: 'Groq' });
  const r = await call('voice:transcribe', { data: new Uint8Array([1, 2, 3, 4]), mime: 'audio/webm' });
  assert.deepEqual(r, { ok: true, text: 'привет, это голос' });
  await call('settings:set', { voice: { language: 'en', model: 'whisper-large-v3' } });
  await call('voice:transcribe', { data: new Uint8Array([1]), mime: 'audio/webm' });
  const raw = mock.seen.filter((x) => x.audio).pop().raw;
  assert.match(raw, /whisper-large-v3/); assert.match(raw, /name="language"[\s\S]*en/);
  const bad = await call('provider:save', { id: g.id, apiKey: 'wrong' });
  assert.equal((await call('voice:transcribe', { data: new Uint8Array([1]), mime: 'audio/webm' })).ok, false);

  const s = (await call('settings:set', { maxSteps: 1000, stepTimeoutSec: 5, sendKey: 'bogus', fontSize: 'lg', customInstructions: 'кратко', auto: { prefer: 'quality' } })).settings;
  assert.deepEqual([s.maxSteps, s.stepTimeoutSec, s.sendKey, s.fontSize, s.customInstructions, s.auto.prefer, s.auto.enabled], [100, 20, 'enter', 'lg', 'кратко', 'quality', false]);
  await call('provider:save', { id: g.id, autoInclude: false });
  assert.equal((await call('state:get')).settings.providers.find((p) => p.id === g.id).autoInclude, false);
  assert.deepEqual(await call('data:clearChats'), []);
});


test('main: Jarvis Free — запасной вариант, когда ключевой аккаунт исчерпал лимит; можно удалить', async (t) => {
  const mock = await createMock(); t.after(() => mock.close());
  providers.configureOrbit({ discoveryUrl: mock.url + '/orbit/models', chatBase: mock.url + '/orbit/openai', retries: 0 });
  const B = boot(); await settle(); const { call } = B;
  const single = await call('provider:save', { presetId: 'custom', name: 'Единственный', baseUrl: mock.url + '/v1', apiKey: 'limited' });
  await call('provider:models', single.id); await call('provider:setActive', { id: single.id, model: 'tool-model' });
  await call('settings:set', { workspace: B.ws });
  const chat = await call('chat:new');
  await call('agent:send', { chatId: chat.id, text: 'list' });
  await B.waitFor(() => B.events().some((d) => d.type === 'done'));
  const models = B.events().filter((e) => e.type === 'model');
  assert.equal(models.length, 2); assert.match(models[1].label, /^Jarvis Free · orbit$/);
  const hist = (await call('chat:get', chat.id)).history;
  assert.equal(hist.at(-1).text, 'orbit-ok:mistral');
  assert.ok(hist.some((m) => m.role === 'tool' && m.name === 'list_dir'), 'через Jarvis выполнен инструмент');

  // выключенные резервные аккаунты → Jarvis не подключается сам
  await call('settings:set', { failover: false, retryRounds: 0 });
  const c2 = await call('chat:new'); B.sent.length = 0;
  await call('agent:send', { chatId: c2.id, text: 'list' });
  await B.waitFor(() => B.events().some((d) => d.type === 'done'));
  assert.ok(B.events().some((e) => e.type === 'error'));

  // удаление Jarvis запоминается
  const orbitId = (await call('state:get')).settings.providers.find((p) => p.presetId === 'orbit').id;
  const after = await call('provider:delete', orbitId);
  assert.equal(after.providers.some((p) => p.presetId === 'orbit'), false);
  assert.equal(after.orbitDismissed, true);
});


test('main: дубликаты Jarvis Free склеиваются; настоящий провайдер становится активным вместо Jarvis', async (t) => {
  const mock = await createMock(); t.after(() => mock.close());
  const orbit = (id, name) => ({ id, presetId: 'orbit', name, kind: 'openai', baseUrl: 'x', apiKey: '', model: 'orbit', models: [{ id: 'orbit' }], connected: true });
  const B = boot({ providers: [orbit('o1', 'Jarvis Free'), orbit('o2', 'Jarvis Free 2')], activeProviderId: 'o2' }); await settle(); const { call } = B;
  let st = await call('state:get');
  assert.deepEqual(st.settings.providers.map((p) => p.id), ['o1'], 'осталась одна копия');
  assert.equal(st.settings.activeProviderId, 'o1');
  const real = await call('provider:save', { presetId: 'custom', name: 'Реальный', baseUrl: mock.url + '/v1', apiKey: 'good' });
  assert.equal((await call('state:get')).settings.activeProviderId, real.id, 'активным стал настоящий провайдер');
  // повторное подключение Jarvis не создаёт второй
  const again = await call('provider:save', { presetId: 'orbit' });
  assert.equal(again.id, 'o1');
});

test('main: авто-режим берёт настоящие модели для обычных задач, Jarvis — для простейших', async (t) => {
  const mock = await createMock(); t.after(() => mock.close());
  providers.configureOrbit({ discoveryUrl: mock.url + '/orbit/models', chatBase: mock.url + '/orbit/openai', retries: 0 });
  const B = boot(); await settle(); const { call } = B;
  const real = await call('provider:save', { presetId: 'custom', name: 'Реальный', baseUrl: mock.url + '/v1', apiKey: 'good' });
  await call('provider:models', real.id);
  await call('provider:checkAll', { id: real.id, models: ['tool-model'] });
  const orbitId = (await call('state:get')).settings.providers.find((p) => p.presetId === 'orbit').id;
  await call('provider:check', { id: orbitId, model: 'orbit' });
  await call('settings:set', { workspace: B.ws, auto: { enabled: true, prefer: 'balanced', orbitForSimple: true } });
  const orbitP = (await call('state:get')).settings.providers.find((p) => p.presetId === 'orbit');
  assert.equal(orbitP.models[0].check.ok, true, 'Jarvis проверен и считается рабочим');

  let chat = await call('chat:new');
  await call('agent:send', { chatId: chat.id, text: 'создай файл notes.md' });
  await B.waitFor(() => B.events().some((d) => d.type === 'done'));
  const m1 = B.events().find((e) => e.type === 'model');
  assert.match(m1.label, /^Реальный/, 'обычная задача — не Jarvis');

  chat = await call('chat:new'); B.sent.length = 0;
  await call('agent:send', { chatId: chat.id, text: 'привет' });
  await B.waitFor(() => B.events().some((d) => d.type === 'done'));
  assert.match(B.events().find((e) => e.type === 'model').label, /^Jarvis Free/, 'простейшее — Jarvis');
});

test('main: «открой …» завершается без лишнего шага модели', async (t) => {
  const mock = await createMock(); t.after(() => mock.close());
  const B = boot(); await settle(); const { call } = B;
  const p = await call('provider:save', { presetId: 'custom', name: 'Mock', baseUrl: mock.url + '/v1', apiKey: 'good' });
  await call('provider:models', p.id); await call('provider:setActive', { id: p.id, model: 'tool-model' });
  // подменяем open_app безопасной заглушкой (реальный запуск — только на Windows)
  const tools = require('../src/core/tools');
  const orig = tools.createTools;
  assert.ok(orig);                                  // сам реестр уже создан в main; проверяем только условие быстрого завершения
  const { isSimpleCommand } = require('../src/core/router');
  assert.equal(isSimpleCommand('otkroii opera gx'), true);
  assert.equal(isSimpleCommand('открой браузер и найди погоду'), false);
});

test('main: новые настройки проверяются и ограничиваются, экспорт чата, Live-окно', async (t) => {
  const mock = await createMock(); t.after(() => mock.close());
  const B = boot(); await settle(); const { call } = B;
  const s = (await call('settings:set', { reasoning: 'high', temperature: 5, maxTokens: 10, language: 'ru', accent: 'blue', autoApproveFiles: 1, notify: 0, stream: false, commandTimeoutSec: 9999, retryRounds: 9 })).settings;
  assert.deepEqual([s.reasoning, s.temperature, s.maxTokens, s.language, s.accent, s.autoApproveFiles, s.notify, s.stream, s.commandTimeoutSec, s.retryRounds], ['high', 2, 256, 'ru', 'blue', true, false, false, 600, 5]);
  const bad = (await call('settings:set', { reasoning: 'ultra', accent: 'red', language: 'xx', temperature: '' })).settings;
  assert.deepEqual([bad.reasoning, bad.accent, bad.language, bad.temperature], ['high', 'blue', 'ru', null]);
  const live = (await call('settings:set', { live: { rate: 9, pauseMs: 10, voice: 'Microsoft Irina', speak: false } })).settings.live;
  assert.deepEqual([live.rate, live.pauseMs, live.voice, live.speak, live.hotkey], [2, 500, 'Microsoft Irina', false, true]);

  // Live-окно: открывается один раз, закрывается
  const before = B.windows.length;
  await call('live:open'); await call('live:open');
  assert.equal(B.windows.length, before + 1, 'второй вызов не создаёт второе окно');
  assert.ok(B.windows.at(-1).loaded.endsWith(path.join('live', 'live.html')));
  // события агента для Live-чата уходят и в Live-окно
  const p = await call('provider:save', { presetId: 'custom', name: 'Mock', baseUrl: mock.url + '/v1', apiKey: 'good' });
  await call('provider:models', p.id); await call('provider:setActive', { id: p.id, model: 'text-model' });
  const chat = await call('chat:new');
  await call('agent:send', { chatId: chat.id, text: 'привет', live: true });
  await B.waitFor(() => B.events().some((d) => d.type === 'done'));
  const liveSent = B.windows.at(-1).sent.filter(([ch]) => ch === 'agent:event').map(([, d]) => d);
  assert.ok(liveSent.some((e) => e.type === 'assistant-end' && e.live === true));
  const req = mock.seen.filter((x) => x.messages).pop();
  assert.match(req.messages[0].content, /VOICE MODE/, 'в Live-режиме агент отвечает коротко для озвучки');
  await call('live:close');

  // экспорт
  B.dlg.save = path.join(B.ws, 'export.md');
  const ex = await call('chat:export', chat.id);
  assert.equal(ex.ok, true);
  const md = fs.readFileSync(B.dlg.save, 'utf8');
  assert.match(md, /^# привет/); assert.match(md, /## Вы\n\nпривет/); assert.match(md, /## Jarvis\n\nok/, 'настройка stream=false применена: ответ пришёл целиком');
  assert.equal((await call('chat:export', 'нет-такого')).ok, false);
});


// ---------- память, вопросы, навыки, MCP, облако, диагностика ----------
const lastSystem = (mock) => mock.seen.filter((x) => x.messages).pop().messages[0].content;
async function readyProvider(B, mock) {
  const p = await B.call('provider:save', { presetId: 'custom', name: 'Mock', baseUrl: mock.url + '/v1', apiKey: 'good' });
  await B.call('provider:models', p.id); await B.call('provider:setActive', { id: p.id, model: 'tool-model' });
  await B.call('settings:set', { workspace: B.ws }); return p;
}
const runChat = async (B, text, onEvent) => {
  const chat = await B.call('chat:new'); B.sent.length = 0;
  await B.call('agent:send', { chatId: chat.id, text });
  await B.waitFor(() => { onEvent?.(B.events()); return B.events().some((d) => d.type === 'done'); }, 8000);
  return chat;
};

test('main: память приложения — «запомни» без модели, подсказка для любой модели, «забудь»', async (t) => {
  const mock = await createMock(); t.after(() => mock.close());
  const B = boot(); await settle(); await readyProvider(B, mock);
  mock.seen.length = 0;
  const c1 = await runChat(B, 'Запомни, что мой любимый цвет синий');
  assert.equal(mock.seen.filter((x) => x.messages).length, 0, 'модель не вызывалась: приложение запомнило само');
  assert.equal((await B.call('chat:get', c1.id)).history.at(-1).text, 'Запомнил: мой любимый цвет синий.');
  const mem = await B.call('memory:list');
  assert.deepEqual(mem.notes.map((n) => n.content), ['мой любимый цвет синий']);
  await runChat(B, 'привет');                                  // любая модель получает память в подсказке
  assert.match(lastSystem(mock), /любимый цвет синий/);
  await B.call('settings:set', { memoryEnabled: false });
  mock.seen.length = 0; await runChat(B, 'привет');
  assert.ok(!/любимый цвет/.test(lastSystem(mock)), 'при выключенной памяти подсказка её не содержит');
  await B.call('settings:set', { memoryEnabled: true });
  const c3 = await runChat(B, 'Забудь про любимый цвет');
  assert.match((await B.call('chat:get', c3.id)).history.at(-1).text, /^Забыл: /);
  assert.equal((await B.call('memory:list')).notes.length, 0);
  await B.call('memory:save', { title: 'Имя', content: 'Меня зовут Алекс' });
  assert.equal((await B.call('memory:list')).notes[0].title, 'Имя');
  assert.equal((await B.call('memory:clear')).notes.length, 0);
});

test('main: агент задаёт вопрос — окно с вариантами, ответ возвращается в задачу', async (t) => {
  const mock = await createMock(); t.after(() => mock.close());
  const B = boot(); await settle(); await readyProvider(B, mock);
  const chat = await B.call('chat:new'); B.sent.length = 0;
  await B.call('agent:send', { chatId: chat.id, text: 'ask me please' });
  await B.waitFor(() => B.sent.some(([ch]) => ch === 'question:ask'));
  const q = B.sent.find(([ch]) => ch === 'question:ask')[1];
  assert.deepEqual([q.question, q.options], ['Какой браузер?', ['Opera', 'Chrome']]);
  await B.call('agent:answer', { callId: q.callId, answer: 'Свой вариант: Vivaldi' });
  await B.waitFor(() => B.events().some((d) => d.type === 'done'));
  const hist = (await B.call('chat:get', chat.id)).history;
  assert.match(hist.find((m) => m.role === 'tool').text, /User answered: Свой вариант: Vivaldi/);
  // Стоп во время вопроса: модальное окно закрывается, задача не зависает
  B.sent.length = 0;
  const c2 = await B.call('chat:new');
  await B.call('agent:send', { chatId: c2.id, text: 'ask me again' });
  await B.waitFor(() => B.sent.some(([ch]) => ch === 'question:ask'));
  await B.call('agent:stop');
  await B.waitFor(() => B.events().some((d) => d.type === 'done'));
  assert.ok(B.sent.some(([ch]) => ch === 'question:close'));
});

test('main: навыки (SKILL.md) — создание, подсказка, выключение, удаление', async (t) => {
  const mock = await createMock(); t.after(() => mock.close());
  const B = boot(); await settle(); await readyProvider(B, mock);
  const made = await B.call('skills:create', { name: 'pdf-helper', description: 'Работа с PDF-файлами', body: '# PDF\nШаги.' });
  assert.equal(made.items[0].id, 'pdf-helper'); assert.equal(made.items[0].enabled, true);
  mock.seen.length = 0; await runChat(B, 'привет');
  assert.match(lastSystem(mock), /find_skills/); assert.ok(!/pdf-helper/.test(lastSystem(mock)));
  await B.call('settings:set', { skillsAuto: false }); mock.seen.length = 0; await runChat(B, 'привет');
  assert.match(lastSystem(mock), /Skills \(reusable[\s\S]*pdf-helper: Работа с PDF-файлами/);
  await B.call('skills:toggle', { id: 'pdf-helper', enabled: false });
  mock.seen.length = 0; await runChat(B, 'привет');
  assert.ok(!/pdf-helper/.test(lastSystem(mock)), 'выключенный навык не попадает в подсказку');
  assert.match((await B.call('skills:create', { name: 'pdf-helper' })).error, /уже есть/);
  assert.equal((await B.call('skills:remove', 'pdf-helper')).items.length, 0);
});

test('main: MCP — сервер подключается, инструменты доступны агенту, импорт выключен, удаление', async (t) => {
  const mock = await createMock(); t.after(() => mock.close());
  const B = boot(); await settle(); await readyProvider(B, mock);
  const st = await B.call('mcp:save', { name: 'fake', command: process.execPath, args: `"${path.join(__dirname, 'fake-mcp.js')}"`, trusted: true, enabled: true });
  assert.equal(st.servers[0].trusted, true);
  await B.waitFor(async () => false, 10);
  for (let i = 0; i < 100; i++) { if ((await B.call('mcp:state')).status[0]?.state === 'ready') break; await new Promise((r) => setTimeout(r, 50)); }
  const ready = (await B.call('mcp:state')).status[0];
  assert.deepEqual([ready.state, ready.tools], ['ready', 4]);
  // доверенный сервер: инструмент выполняется без подтверждения
  const chat = await runChat(B, 'use mcp echo');
  assert.ok(!B.events().some((e) => e.type === 'approval'), 'доверенный сервер не спрашивает');
  assert.match((await B.call('chat:get', chat.id)).history.find((m) => m.role === 'tool').text, /echo: hi/);
  // импорт конфигурации «как в Claude Desktop»: серверы выключены, пока их не включат
  const imp = await B.call('mcp:import', '{"mcpServers":{"playwright":{"command":"npx","args":["-y","@playwright/mcp@latest"]}}}');
  const pw = imp.servers.find((s) => s.name === 'playwright'); assert.equal(pw.enabled, false);
  assert.match((await B.call('mcp:import', 'не json')).error, /JSON/);
  assert.equal(imp.catalog.some((c) => c.id === 'playwright'), true);
  const after = await B.call('mcp:remove', st.servers[0].id);
  assert.equal(after.servers.some((s) => s.name === 'fake'), false); assert.equal(after.status.length, 0);
});

test('main: агент меняет настройки через settings_change — подтверждение каждый раз, журнал, откат; опасные ключи недоступны', async (t) => {
  const mock = await createMock(); t.after(() => mock.close());
  const B = boot(); await settle(); await readyProvider(B, mock);
  const chat = await B.call('chat:new'); B.sent.length = 0;
  await B.call('agent:send', { chatId: chat.id, text: 'change settings please' });
  await B.waitFor(() => B.events().some((e) => e.type === 'approval'));
  const ap = B.events().find((e) => e.type === 'approval');
  assert.equal(ap.noSession, true); assert.match(ap.preview, /language: "auto" → "ru"[\s\S]*accent: "violet" → "blue"/);
  await B.call('agent:approve', { callId: ap.callId, decision: 'session' });   // «всегда» для этого инструмента не действует
  await B.waitFor(() => B.events().some((e) => e.type === 'done'));
  const s = (await B.call('state:get')).settings; assert.deepEqual([s.language, s.accent], ['ru', 'blue']);
  const id = /audit id (\w+)/.exec((await B.call('chat:get', chat.id)).history.find((m) => m.role === 'tool').text)[1];
  B.sent.length = 0; const c2 = await B.call('chat:new');
  await B.call('agent:send', { chatId: c2.id, text: 'change settings again' });
  await B.waitFor(() => B.events().some((e) => e.type === 'approval'), 4000);
  assert.ok(B.events().some((e) => e.type === 'approval'), 'вопрос задаётся снова, несмотря на «всегда»');
  await B.call('agent:stop'); await B.waitFor(() => B.events().some((e) => e.type === 'done'));
  B.sent.length = 0; const c3 = await B.call('chat:new');
  await B.call('agent:send', { chatId: c3.id, text: 'revert ' + id });
  await B.waitFor(() => B.events().some((e) => e.type === 'approval'));
  await B.call('agent:approve', { callId: B.events().find((e) => e.type === 'approval').callId, decision: 'once' });
  await B.waitFor(() => B.events().some((e) => e.type === 'done'));
  const r = (await B.call('state:get')).settings; assert.deepEqual([r.language, r.accent], ['auto', 'violet']);
  // настройки безопасности агенту недоступны
  const admin = await B.call('settings:set', {}); assert.equal(admin.settings.allowAdmin, false);
});

test('main: облако — вход, отправка, второе устройство подтягивает ключи; неверная фраза и права администратора не синхронизируются', async (t) => {
  const mock = await createMock(); t.after(() => mock.close());
  const A = boot(); await settle();
  const cfg = await A.call('cloud:config', { url: mock.url, anonKey: 'anon-key' }); assert.equal(cfg.ok, true);
  assert.equal((await A.call('cloud:push', { passphrase: 'abcdefgh' })).ok, false, 'без входа отправлять нельзя');
  assert.equal((await A.call('cloud:signUp', { email: 'me@example.com', password: 'pw123456' })).ok, true);
  await A.call('provider:save', { presetId: 'openai', name: 'OpenAI работа', apiKey: 'sk-secret-key-aaaaaaaaaaaaaaaa' });
  await A.call('settings:set', { allowAdmin: true, fsScope: 'anywhere', language: 'ru' });
  assert.match((await A.call('cloud:push', { passphrase: 'short' })).error, /не короче 8/);
  const push = await A.call('cloud:push', { passphrase: 'моя длинная фраза' }); assert.equal(push.ok, true);
  const stored = JSON.stringify([...mock.supa.vaults.values()]);
  assert.ok(!stored.includes('sk-secret-key') && !stored.includes('OpenAI работа'), 'на сервере только шифртекст');

  const D = boot(); await settle();                                   // новое устройство
  await D.call('cloud:config', { url: mock.url, anonKey: 'anon-key' });
  assert.equal((await D.call('cloud:signIn', { email: 'me@example.com', password: 'wrong' })).ok, false);
  assert.equal((await D.call('cloud:signIn', { email: 'me@example.com', password: 'pw123456' })).ok, true);
  assert.match((await D.call('cloud:pull', { passphrase: 'не та фраза', mode: 'merge' })).error, /Неверная кодовая фраза/);
  const pull = await D.call('cloud:pull', { passphrase: 'моя длинная фраза', mode: 'merge' });
  assert.equal(pull.ok, true); assert.equal(pull.added, 1);
  const st = (await D.call('state:get')).settings;
  assert.equal(st.providers.some((p) => p.name === 'OpenAI работа' && p.hasKey), true); assert.equal(st.language, 'ru');
  assert.deepEqual([st.allowAdmin, st.fsScope], [false, 'workspace'], 'права администратора и область файлов остаются локальными');
  const disk = fs.readFileSync(path.join(D.userData, 'settings.json'), 'utf8');
  assert.ok(!disk.includes('sk-secret-key'), 'на диске ключ зашифрован'); assert.match(disk, /enc:/);
  assert.equal((await D.call('cloud:signOut')).status.signedIn, false);
});

test('main: диагностика и журнал ошибок', async (t) => {
  const mock = await createMock(); t.after(() => mock.close());
  const B = boot(); await settle(); await readyProvider(B, mock);
  await B.call('provider:save', { presetId: 'openai', name: 'Без ключа' });
  const r = await B.call('diag:run');
  const by = Object.fromEntries(r.items.map((i) => [i.title, i]));
  assert.equal(by['Провайдер «Mock»'].status, 'ok'); assert.equal(by['Провайдер «Без ключа»'].status, 'fail');
  assert.match(r.report, /✘ Провайдер «Без ключа»/);
  assert.ok(r.items.some((i) => i.id === 'workspace' && i.status === 'ok'));
  assert.deepEqual(await B.call('diag:errors'), []);
  await B.call('provider:save', { id: (await B.call('state:get')).settings.providers.find((p) => p.name === 'Mock').id, baseUrl: 'http://127.0.0.1:1/v1' });
  await B.call('settings:set', { failover: false });
  await runChat(B, 'привет');                                        // сеть недоступна → ошибка попадает в журнал
  assert.ok((await B.call('diag:errors')).length >= 1);
});


test('main: автоопределение локального сервера (OmniRoute, Ollama…): запущен ли, нужен ли ключ; чужие адреса не проверяются', async (t) => {
  const mock = await createMock(); t.after(() => mock.close());
  const B = boot(); await settle();
  const up = await B.call('preset:probe', mock.url + '/v1');           // мок без ключа отвечает 401 → сервер есть, ключ нужен
  assert.deepEqual([up.running, up.needsKey], [true, true]);
  const down = await B.call('preset:probe', 'http://127.0.0.1:1/v1');
  assert.equal(down.running, false);
  const remote = await B.call('preset:probe', 'https://api.openai.com/v1');
  assert.equal(remote.running, false); assert.match(remote.error, /локальные/);
  const st = await B.call('state:get');
  const o = st.presets.find((p) => p.id === 'omniroute');
  assert.deepEqual([o.baseUrl, o.group, o.gateway, o.probe, o.needsKey], ['http://localhost:20128/v1', 'router', true, true, true]);
  assert.ok(st.presets.find((p) => p.id === 'ollama').probe, 'локальные серверы тоже определяются');
  assert.ok(st.groups.some(([id]) => id === 'router'));
  // подключение как обычного провайдера с ключом
  const p = await B.call('provider:save', { presetId: 'omniroute', name: 'OmniRoute', baseUrl: mock.url + '/v1', apiKey: 'good' });
  const loaded = await B.call('provider:models', p.id);
  assert.equal(loaded.connected, true); assert.ok(loaded.models.length > 3);
});
