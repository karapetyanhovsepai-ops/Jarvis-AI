'use strict';
// Проверка интерфейса в headless Chromium с подставным API. Пропускается, если puppeteer не установлен.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');

let puppeteer = null;
for (const base of [__dirname, '/opt/npm-tools/node_modules']) {
  try { puppeteer = createRequire(base + '/').call ? createRequire(path.join(base, 'x.js'))('puppeteer-core') : null; if (puppeteer) break; } catch { /* дальше */ }
}
const chrome = process.env.CHROME_PATH || ['/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'].find((p) => fs.existsSync(p));
const OUT = process.env.SHOTS || path.join(__dirname, 'shots');

test('интерфейс: подключение провайдера, проверка моделей, чат с подтверждением', { skip: !puppeteer || !chrome, timeout: 60000 }, async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({ executablePath: chrome, args: ['--no-sandbox', '--allow-file-access-from-files'], headless: true, defaultViewport: { width: 1240, height: 800 } });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => { errors.push(e.message); console.error('PAGEERR', e.message); });
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.evaluateOnNewDocument(fs.readFileSync(path.join(__dirname, 'stub-api.js'), 'utf8'));
    await page.goto('file://' + path.join(__dirname, '..', 'src', 'renderer', 'index.html'));
    await page.waitForSelector('#settings:not([hidden]) .pdetail', { timeout: 6000 }).catch(async (e) => { console.error('BODY', await page.evaluate(() => (document.querySelector('pre') || document.body).innerText.slice(0, 400))); throw e; });
    assert.equal(await page.$eval('#sendBtn', (e) => e.classList.contains('stop')), false, 'после запуска приложение не «работает» само (пустой список запущенных задач)');
    assert.equal(await page.$eval('#pauseBtn', (e) => e.hidden), true);
    await page.evaluate(() => { document.getElementById('settings').hidden = true; }); await page.evaluate(() => { document.documentElement.dataset.bg = 'aurora'; });
    await page.screenshot({ path: path.join(OUT, '0-welcome.png') });
    await page.evaluate(() => { document.getElementById('settings').hidden = false; });
    await page.screenshot({ path: path.join(OUT, '1-first-run-settings.png') });

    // ключ → подключение → модели с проверкой
    await page.type('#keyInput', 'sk-or-v1-abcdefghijklmnopqrstuvwxyz123456');
    await page.evaluate(() => [...document.querySelectorAll('.pdetail .btn')].find((b) => /Подключиться/.test(b.textContent)).click());
    await page.waitForSelector('.mrow');
    await page.waitForFunction(() => document.querySelectorAll('.chipst.st-good').length >= 3, { timeout: 15000 }).catch(() => {});
    await new Promise((r) => setTimeout(r, 1200));
    await page.screenshot({ path: path.join(OUT, '2-models-checked.png') });
    const chips = await page.$$eval('.mrow .chipst', (els) => els.map((e) => e.textContent));
    assert.ok(chips.some((c) => c === 'работает · инструменты'), chips.join('|'));
    assert.ok(chips.some((c) => c === 'не работает'), 'ошибочная модель помечена');
    assert.ok(chips.some((c) => c === 'работает · без инструментов'));

    // вкладка безопасности
    await page.click('.tab[data-tab="security"]');
    await page.waitForSelector('.trow');
    await page.screenshot({ path: path.join(OUT, '3-security.png') });
    await page.click('#closeSettings');
    const pill = await page.$eval('#pillText', (e) => e.textContent);
    assert.match(pill, /OpenRouter · /);

    // чат: стрим, инструменты, подтверждение
    await page.type('#input', 'Посмотри папку и запиши план');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.approve:not([hidden]) .btn.primary', { timeout: 5000 });
    await page.screenshot({ path: path.join(OUT, '4-approval.png') });
    await page.click('.approve .btn.primary');
    await page.waitForFunction(() => /Готово/.test(document.querySelector('#messages').textContent), { timeout: 5000 });
    await new Promise((r) => setTimeout(r, 300));
    await page.screenshot({ path: path.join(OUT, '5-chat-done.png') });

    const log = await page.evaluate(() => window.__log);
    assert.deepEqual(log.find((l) => l[0] === 'approve'), ['approve', 'b', 'once']);
    const stats = await page.evaluate(() => ({
      user: document.querySelectorAll('.msg.user').length, ai: document.querySelectorAll('.msg.ai').length,
      tools: [...document.querySelectorAll('.tool')].map((t) => t.className.match(/s-(\w+)/)[1]),
      code: !!document.querySelector('.msg.ai .code pre'), table: !!document.querySelector('.msg.ai table'), link: !!document.querySelector('.msg.ai a[data-href]'),
      sendIsSend: !document.querySelector('#sendBtn').classList.contains('stop')
    }));
    assert.equal(stats.user, 1); assert.equal(stats.ai, 2);
    assert.deepEqual(stats.tools, ['ok', 'ok', 'error']);
    assert.ok(stats.code && stats.table && stats.link && stats.sendIsSend);

    // история ввода стрелками, как в терминале
    await page.focus('#input');
    await page.keyboard.press('ArrowUp');
    assert.equal(await page.$eval('#input', (e) => e.value), 'Посмотри папку и запиши план');
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.$eval('#input', (e) => e.value), '', 'вернулся пустой черновик');
    await page.type('#input', 'черновик'); await page.keyboard.press('ArrowUp');
    assert.equal(await page.$eval('#input', (e) => e.value), 'Посмотри папку и запиши план');
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.$eval('#input', (e) => e.value), 'черновик', 'черновик сохранён');
    await page.$eval('#input', (e) => { e.value = ''; e.dispatchEvent(new Event('input')); });
    assert.equal(await page.$$eval('.msg.user .uacts button', (b) => b.length), 2, 'у сообщения есть «копировать» и «повторить»');

    // меню модели и новый чат
    await page.click('#modelPill'); await page.waitForSelector('#menu button.on');
    await page.screenshot({ path: path.join(OUT, '6-model-menu.png') });
    await page.keyboard.press('Escape');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});


const MEDIA_STUB = `
  window.__streamStopped = false;
  navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [{ stop() { window.__streamStopped = true; } }] });
  window.MediaRecorder = class { static isTypeSupported() { return true; } constructor(s, o) { this.state = 'inactive'; this.mimeType = (o && o.mimeType) || 'audio/webm'; }
    start() { this.state = 'recording'; this.iv = setInterval(() => this.ondataavailable && this.ondataavailable({ data: new Blob([new Uint8Array(2000)]) }), 80); }
    stop() { clearInterval(this.iv); this.state = 'inactive'; this.ondataavailable && this.ondataavailable({ data: new Blob([new Uint8Array(4000)]) }); this.onstop && this.onstop(); } };
`;

test('интерфейс: несколько аккаунтов, общие настройки, плюс-меню, закрепление, голос, авто-режим', { skip: !puppeteer || !chrome, timeout: 90000 }, async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({ executablePath: chrome, args: ['--no-sandbox', '--allow-file-access-from-files'], headless: true, defaultViewport: { width: 1240, height: 800 } });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('dialog', (d) => d.accept());
    await page.evaluateOnNewDocument(fs.readFileSync(path.join(__dirname, 'stub-api.js'), 'utf8'));
    await page.evaluateOnNewDocument(MEDIA_STUB);
    await page.goto('file://' + path.join(__dirname, '..', 'src', 'renderer', 'index.html'));
    await page.waitForSelector('#settings:not([hidden]) .pdetail');
    const click = (sel, text) => page.evaluate((s, tx) => { const el = [...document.querySelectorAll(s)].find((e) => !tx || e.textContent.trim().includes(tx)); if (!el) throw new Error('нет ' + s + ' ' + tx); el.click(); }, sel, text);
    const connectWith = async (key, name) => {
      if (name !== undefined) { await page.$eval('#nameInput', (e, v) => { e.value = v; e.dispatchEvent(new Event('input')); }, name); }
      await page.type('#keyInput', key);
      await click('.pdetail .btn', /Подключиться/.test(await page.$eval('.pdetail', (d) => d.textContent)) ? 'Подключиться' : 'Сохранить');
      await page.waitForSelector('.mrow');
    };

    // три аккаунта одного провайдера
    await connectWith('sk-or-v1-aaaaaaaaaaaaaaaaaaaaaaaaaaaa1111', 'OpenRouter работа');
    await click('.plist .prow', 'OpenRouter'); // уже выбран аккаунт; ниже — добавить ещё
    await click('.pdetail .btn', 'Добавить ещё аккаунт');
    assert.equal(await page.$eval('#nameInput', (e) => e.value), 'OpenRouter 2', 'предложено имя второго аккаунта');
    await connectWith('sk-or-v1-bbbbbbbbbbbbbbbbbbbbbbbbbbbb2222');
    await click('.pdetail .btn', 'Добавить ещё аккаунт');
    await connectWith('sk-or-v1-cccccccccccccccccccccccccccc3333', 'OpenRouter личный');
    const accounts = await page.$$eval('.plist .prow .pn', (els) => els.map((e) => e.textContent));
    assert.deepEqual(accounts.filter((n) => /^OpenRouter/.test(n)).slice(0, 3), ['OpenRouter работа', 'OpenRouter 2', 'OpenRouter личный']);
    await page.screenshot({ path: path.join(OUT, '7-multi-accounts.png') });

    // Groq для голоса
    await click('.plist .prow', 'Groq');
    await connectWith('gsk_dddddddddddddddddddddddddddd');

    // вкладка «Общие»
    await click('.tab', 'Агент');
    await page.waitForSelector('.switch');
    await page.screenshot({ path: path.join(OUT, '8-general.png') });
    await page.evaluate(() => document.querySelector('.switch input').click());       // авто-режим
    await page.waitForFunction(() => document.querySelector('.switch input').checked);
    await click('.seg button', 'Бесплатные');
    await click('.tab', 'Интерфейс'); await page.waitForSelector('.icon-opt');
    await page.evaluate(() => document.querySelectorAll('.icon-opt')[4].click()); await page.waitForFunction(() => document.querySelectorAll('.icon-opt')[4].classList.contains('on'));
    await page.screenshot({ path: 'test/shots/19-look.png' });
    await click('.seg button', 'Крупный');
    await click('.seg button', 'Ctrl+Enter');
    const logs = await page.evaluate(() => window.__log.filter((l) => l[0] === 'set').map((l) => l[1]));
    assert.ok(logs.some((l) => l.includes('"enabled":true')) && logs.some((l) => l.includes('free')) && logs.some((l) => l.includes('"fontSize":"lg"')) && logs.some((l) => l.includes('ctrl-enter')));
    assert.ok((await page.evaluate(() => window.__log)).some((l) => l[0] === 'zoom' && l[1] === 1.12), 'масштаб интерфейса применён');
    await page.click('#closeSettings');
    assert.match(await page.$eval('#pillText', (e) => e.textContent), /^Авто-режим/);
    assert.equal(await page.$eval('#autoChip', (e) => e.classList.contains('on')), true);

    // плюс-меню: заметка, ссылка, папка, изображение
    await page.click('#plusBtn'); await page.waitForSelector('#menu:not([hidden]) button');
    await page.screenshot({ path: path.join(OUT, '9-plus-menu.png') });
    await click('#menu button', 'Заметка');
    await page.waitForSelector('.dlg textarea');
    await page.type('.dlg textarea', 'отвечай одним словом');
    await click('.dlg .btn', 'Добавить');
    await page.click('#plusBtn'); await click('#menu button', 'Ссылка');
    await page.waitForSelector('.dlg input'); await page.type('.dlg input', 'https://example.com/docs'); await page.keyboard.press('Enter');
    await page.click('#plusBtn'); await click('#menu button', 'Папка');
    await page.click('#plusBtn'); await click('#menu button', 'Изображение');
    await page.waitForFunction(() => document.querySelectorAll('.pchip').length === 4);
    await page.screenshot({ path: path.join(OUT, '10-pins.png') });
    // открепить заметку
    await page.evaluate(() => document.querySelector('.pchip .px').click());
    await page.waitForFunction(() => document.querySelectorAll('.pchip').length === 3);

    // голосовой ввод
    await page.click('#micBtn'); await page.waitForSelector('#micBtn.rec');
    await page.click('#micBtn');
    await page.waitForFunction(() => document.querySelector('#input').value.includes('найди погоду'));
    assert.equal(await page.evaluate(() => window.__streamStopped), true, 'микрофон освобождён');
    assert.equal(await page.$eval('#micBtn', (e) => e.className), 'mic');

    // отправка: в режиме Ctrl+Enter обычный Enter не отправляет
    await page.focus('#input'); await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => window.__lastSend), undefined);
    await page.keyboard.down('Control'); await page.keyboard.press('Enter'); await page.keyboard.up('Control');
    await page.waitForFunction(() => window.__lastSend);
    const sent = await page.evaluate(() => window.__lastSend);
    assert.equal(sent.images.length, 1); assert.match(sent.text, /погоду/);
    await page.waitForSelector('.autonote');
    assert.match(await page.$eval('.autonote', (e) => e.textContent), /Groq · llama-3\.1-8b-instant.*простой вопрос/);
    assert.equal(await page.$$eval('.msg.user .thumb', (e) => e.length), 1, 'миниатюра изображения в сообщении');
    assert.equal(await page.$$eval('.pchip.img', (e) => e.length), 0, 'изображение ушло вместе с сообщением');
    assert.equal(await page.$$eval('.pchip', (e) => e.length), 2, 'закреплённое осталось в чате');
    await page.screenshot({ path: path.join(OUT, '11-chat-auto.png') });

    // пока агент работает, Enter не должен молча останавливать его и отправлять второе
    const sendsBefore = await page.evaluate(() => window.__sends);
    await page.type('#input', 'второе сообщение');
    await page.keyboard.down('Control'); await page.keyboard.press('Enter'); await page.keyboard.up('Control');
    assert.equal(await page.evaluate(() => window.__sends), sendsBefore, 'второе сообщение не ушло');
    assert.match(await page.$eval('#toast', (e) => e.textContent), /ещё работает/);
    assert.equal(await page.$eval('#input', (e) => e.value), 'второе сообщение', 'текст остался в поле');
    await page.$eval('#input', (e) => { e.value = ''; e.dispatchEvent(new Event('input')); });
    await page.keyboard.press('ArrowUp');
    assert.match(await page.$eval('#input', (e) => e.value), /погоду/, 'история ввода работает и в этом режиме');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('интерфейс: история ввода, продолжить, поиск, группы провайдеров, настройки, живой голос, Live и экспорт', { skip: !puppeteer || !chrome, timeout: 120000 }, async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({ executablePath: chrome, args: ['--no-sandbox', '--allow-file-access-from-files'], headless: true, defaultViewport: { width: 1240, height: 800 } });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('dialog', (d) => d.accept());
    await page.evaluateOnNewDocument(fs.readFileSync(path.join(__dirname, 'stub-api.js'), 'utf8'));
    await page.evaluateOnNewDocument(MEDIA_STUB);
    await page.goto('file://' + path.join(__dirname, '..', 'src', 'renderer', 'index.html'));
    await page.waitForSelector('#settings:not([hidden]) .pdetail');
    const click = (sel, text) => page.evaluate((s, tx) => { const el = [...document.querySelectorAll(s)].find((e) => !tx || e.textContent.trim().includes(tx)); if (!el) throw new Error('нет ' + s + ' ' + tx); el.click(); }, sel, text);
    const logs = () => page.evaluate(() => window.__log);

    // группы провайдеров и поиск
    const heads = await page.$$eval('#addList .ghead', (e) => e.map((x) => x.textContent));
    assert.equal(heads.length, 6, 'заголовки групп: ' + heads);   // + группа «Роутеры»
    await page.type('.psearch', 'groq');
    assert.deepEqual(await page.$$eval('#addList .prow .pn', (e) => e.map((x) => x.textContent)), ['Groq']);
    await page.$eval('.psearch', (e) => { e.value = ''; e.dispatchEvent(new Event('input')); });
    await click('#addList .prow', 'OpenRouter');
    await page.type('#keyInput', 'sk-or-v1-zzzzzzzzzzzzzzzzzzzzzzzzzzzz9999');
    await click('.pdetail .btn', 'Подключиться');
    await page.waitForSelector('.mrow');

    // настройки: уровень рассуждения, температура, акцент, правки файлов
    await click('.tab', 'Агент'); await page.waitForSelector('.switch');
    await click('.seg button', 'Низкий');
    await page.$eval('input.ctl.num[placeholder="авто"]', (e) => { e.value = '0.4'; e.dispatchEvent(new Event('change')); });
    await click('.tab', 'Интерфейс');
    await click('.sw[title="blue"]');
    await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() === '#4c8dff');
    const setLog = (await logs()).filter((l) => l[0] === 'set').map((l) => l[1]).join('|');
    assert.ok(setLog.includes('"reasoning":"low"') && setLog.includes('"temperature":"0.4"') && setLog.includes('"accent":"blue"'), setLog);
    await page.screenshot({ path: path.join(OUT, '12-general-more.png') });
    await page.click('#closeSettings');

    // меню модели: уровень рассуждения
    await page.click('#modelPill'); await page.waitForSelector('#menu .rrow');
    await click('#menu .rrow button', 'Высокий');
    assert.ok((await logs()).some((l) => l[0] === 'set' && l[1].includes('"reasoning":"high"')));
    await page.keyboard.press('Escape');

    // отправка → история стрелками → Enter во время работы не останавливает
    await page.type('#input', 'первая команда'); await page.keyboard.press('Enter');
    await page.waitForSelector('.approve:not([hidden])');
    await page.type('#input', 'вторая'); await page.keyboard.press('Enter');
    assert.equal((await logs()).some((l) => l[0] === 'stop'), false, 'Enter не останавливает работающего агента');
    assert.match(await page.$eval('#toast', (e) => e.textContent), /ещё работает/);
    await page.$eval('#input', (e) => { e.value = ''; });
    await page.click('.approve .btn.primary');
    await page.waitForFunction(() => /Готово/.test(document.querySelector('#messages').textContent));
    await page.waitForFunction(() => !document.querySelector('#sendBtn').classList.contains('stop'));
    await page.focus('#input');
    await page.keyboard.press('ArrowUp');
    assert.equal(await page.$eval('#input', (e) => e.value), 'первая команда');
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.$eval('#input', (e) => e.value), '');

    // кнопка «Продолжить» после ошибки
    await page.evaluate(() => window.__emit({ chatId: window.__chatIds()[0], type: 'error', text: 'HTTP 413: Prompt too long' }));
    await page.waitForSelector('.msg.err .errbtns');
    await page.evaluate(() => { window.__lastSend = undefined; });
    await click('.msg.err .btn', 'Продолжить');
    await page.waitForFunction(() => window.__lastSend && /Продолжай/.test(window.__lastSend.text));
    await page.waitForSelector('.approve:not([hidden])'); await page.click('.approve .btn.primary');
    await page.waitForFunction(() => !document.querySelector('#sendBtn').classList.contains('stop'));

    // повтор и копирование сообщения пользователя
    await page.evaluate(() => { window.__lastSend = undefined; });
    await page.hover('.msg.user');
    await click('.msg.user .uacts [data-act="repeat"]');
    await page.waitForFunction(() => window.__lastSend);
    await page.waitForSelector('.approve:not([hidden])'); await page.click('.approve .btn.primary');
    await page.waitForFunction(() => !document.querySelector('#sendBtn').classList.contains('stop'));

    // поиск по чатам
    await page.type('#chatSearch', 'zzzz');
    assert.match(await page.$eval('#chats', (e) => e.textContent), /Пока нет чатов/);
    await page.$eval('#chatSearch', (e) => { e.value = 'перв'; e.dispatchEvent(new Event('input')); });
    assert.equal(await page.$$eval('#chats .citem', (e) => e.length), 1);
    await page.$eval('#chatSearch', (e) => { e.value = ''; e.dispatchEvent(new Event('input')); });

    // экспорт и Live
    await page.click('#exportBtn');
    await page.waitForFunction(() => /Сохранено/.test(document.querySelector('#toast').textContent));
    await page.click('#liveBtn');
    assert.ok((await logs()).some((l) => l[0] === 'openLive'));

    // голос «в реальном времени»: текст появляется во время записи
    await page.evaluate(() => { window.__voiceInterval = 250; window.__sttSeq = ['открой браузер']; });
    await click('.chip', 'Авто'); // выключить авто, чтобы поле не мешало
    await page.evaluate(() => { document.querySelector('#input').value = ''; });
    // у stub нет Groq: голосовой провайдер добавим через API
    await page.evaluate(() => window.api.saveProvider({ presetId: 'groq', apiKey: 'gsk_aaaaaaaaaaaaaaaaaaaaaaaaaaaa' }));
    await page.click('#micBtn'); await page.waitForSelector('#micBtn.rec');
    await page.waitForFunction(() => document.querySelector('#input').value === 'открой браузер' && document.querySelector('#input').classList.contains('live'), { timeout: 6000 });
    await page.screenshot({ path: path.join(OUT, '13-live-voice-text.png') });
    await page.click('#micBtn');
    await page.waitForFunction(() => document.querySelector('#input').value.includes('найди погоду') && !document.querySelector('#input').classList.contains('live'));
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('интерфейс: память, навыки и MCP, облако, диагностика, окно вопроса, права администратора', { skip: !puppeteer || !chrome, timeout: 90000 }, async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({ executablePath: chrome, args: ['--no-sandbox', '--allow-file-access-from-files'], headless: true, defaultViewport: { width: 1240, height: 800 } });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('dialog', (d) => d.accept());
    await page.evaluateOnNewDocument(fs.readFileSync(path.join(__dirname, 'stub-api.js'), 'utf8'));
    await page.goto('file://' + path.join(__dirname, '..', 'src', 'renderer', 'index.html'));
    await page.waitForSelector('#settings:not([hidden]) .pdetail');
    const click = (sel, text) => page.evaluate((s, tx) => { const el = [...document.querySelectorAll(s)].find((e) => !tx || e.textContent.trim().includes(tx)); if (!el) throw new Error('нет ' + s + ' ' + tx); el.click(); }, sel, text);
    const log = () => page.evaluate(() => window.__log);

    // OmniRoute: локальный роутер находится автоматически
    await click('.prow', 'OmniRoute');
    await page.waitForFunction(() => /Сервер найден: http:\/\/localhost:20128\/v1 — нужен ключ/.test(document.querySelector('#probe')?.textContent || ''));
    assert.ok((await log()).some((l) => l[0] === 'probe' && l[1] === 'http://localhost:20128/v1'));
    await page.screenshot({ path: path.join(OUT, '23-omniroute.png') });

    // память
    await click('.tab', 'Память'); await page.waitForSelector('.secbody .sec-row .btn.danger');
    assert.match(await page.$eval('.secbody', (e) => e.textContent), /Любимый цвет[\s\S]*синий/);
    await page.type('.secbody input.ctl', 'Имя'); await page.type('.secbody textarea.ctl', 'Алекс');
    await click('.secbody .btn.primary', 'Добавить');
    await page.waitForFunction(() => /Имя[\s\S]*Алекс/.test(document.querySelector('.secbody').textContent));
    await page.screenshot({ path: path.join(OUT, '18-memory.png') });
    await click('.secbody .btn.danger', 'Забыть');
    await page.waitForFunction(() => window.__log.some((l) => l[0] === 'memoryDelete'));

    // навыки и MCP
    await click('.tab', 'Навыки'); await page.waitForFunction(() => /pdf-helper/.test(document.querySelector('.secbody')?.textContent || ''));
    await page.evaluate(() => document.querySelector('.secbody .switch input').click());
    await click('.tab', 'Инструменты'); await page.waitForFunction(() => /Серверы MCP/.test(document.querySelector('.secbody')?.textContent || ''));
    assert.match(await page.$eval('.secbody', (e) => e.textContent), /Серверы MCP[\s\S]*Playwright/);
    await page.evaluate(() => [...document.querySelectorAll('.secbody .btn')].find((b) => b.textContent.trim() === 'Добавить').click());   // кнопка в каталоге примеров
    await page.waitForSelector('.secbody input.ctl[placeholder="Команда, например npx"]');
    assert.equal(await page.$eval('.secbody input.ctl[placeholder="Команда, например npx"]', (e) => e.value), 'npx');
    await click('.secbody .btn.primary', 'Добавить и запустить');
    await page.waitForFunction(() => window.__log.some((l) => l[0] === 'mcpSave' && l[1] === 'playwright'));
    await page.waitForFunction(() => /работает · инструментов: 4/.test(document.querySelector('.secbody').textContent));
    await page.evaluate(() => [...document.querySelectorAll('.secbody label.chk input')].pop().click());   // «доверять»
    await page.waitForFunction(() => window.__log.some((l) => l[0] === 'mcpSave' && l[2] === true));
    await page.screenshot({ path: path.join(OUT, '19-extensions.png') });

    // облако
    await click('.tab', 'Облако'); await page.waitForSelector('.secbody input.ctl');
    await page.type('.secbody input.ctl', 'https://abc.supabase.co'); await click('.secbody .btn', 'Сохранить');
    await page.waitForFunction(() => /Сохранено/.test(document.querySelector('.secbody').textContent));
    await click('.secbody .btn', 'Показать SQL'); await page.waitForSelector('.sqlbox');
    await page.type('.secbody input[placeholder="email"]', 'me@example.com'); await page.type('.secbody input[placeholder^="пароль"]', 'bad');
    await click('.secbody .btn.primary', 'Войти');
    await page.waitForFunction(() => /Invalid login/.test(document.querySelector('.secbody').textContent));
    await page.$eval('.secbody input[placeholder^="пароль"]', (e) => { e.value = ''; });
    await page.type('.secbody input[placeholder^="пароль"]', 'pw123456'); await click('.secbody .btn.primary', 'Войти');
    await page.waitForFunction(() => /Вы вошли: me@example.com/.test(document.querySelector('.secbody').textContent));
    await page.type('.secbody input[placeholder^="Кодовая"]', 'short'); await click('.secbody .btn.primary', 'Отправить');
    await page.waitForFunction(() => /не короче 8/.test(document.querySelector('.secbody').textContent));
    await page.$eval('.secbody input[placeholder^="Кодовая"]', (e) => { e.value = ''; });
    await page.type('.secbody input[placeholder^="Кодовая"]', 'длинная фраза');
    await click('.secbody .btn.primary', 'Отправить');
    await page.waitForFunction(() => window.__log.some((l) => l[0] === 'push'));
    await page.type('.secbody input[placeholder^="Кодовая"]', '');
    await click('.secbody .btn', 'Загрузить');
    await page.waitForFunction(() => /Загружено: добавлено 1/.test(document.querySelector('.secbody').textContent) || /Неверная/.test(document.querySelector('.secbody').textContent));
    await page.screenshot({ path: path.join(OUT, '20-cloud.png') });

    // диагностика
    await page.evaluate(() => document.getElementById('closeSettings').click());
    await page.evaluate(() => document.getElementById('tabAgents').click()); await page.waitForSelector('.rm-empty .btn.primary');
    await page.evaluate(() => document.querySelector('.rm-empty .btn.primary').click()); await page.waitForSelector('.dlg input'); await page.type('.dlg input', 'Тестовая комната');
    await page.evaluate(() => [...document.querySelectorAll('.dlg .btn')].find((b) => /Готово/.test(b.textContent)).click()); await page.waitForSelector('.ag-main');
    await page.type('.ag-main textarea', 'Подготовь отчёт и найди три источника'); await click('.ag-main .btn.primary', 'Запустить главного агента');
    await page.waitForSelector('.ag-hist'); assert.match(await page.$eval('.rm-scene', (e) => e.textContent), /Главный агент/);
    await page.screenshot({ path: 'test/shots/20-agents.png' });
    await page.evaluate(() => document.getElementById('tabSched').click()); await page.waitForSelector('#schedView .btn.primary');
    await page.evaluate(() => [...document.querySelectorAll('#schedView .btn')].find((b) => /Новый таймер/.test(b.textContent)).click()); await page.waitForSelector('.dlg textarea');
    await page.type('.dlg input.ctl', 'Пост в канал'); await page.type('.dlg textarea', 'Напиши и опубликуй пост о новостях'); await page.screenshot({ path: 'test/shots/21-schedule-dialog.png' });
    await page.evaluate(() => [...document.querySelectorAll('.dlg .btn')].find((b) => /Создать/.test(b.textContent)).click()); await page.waitForSelector('#schedView .ag-card');
    assert.match(await page.$eval('#schedView', (e) => e.textContent), /Пост в канал[\s\S]*Следующий запуск/);
    await page.screenshot({ path: 'test/shots/22-schedule.png' });
    await page.evaluate(() => document.getElementById('tabChats').click()); await page.waitForFunction(() => document.getElementById('agentsView').hidden && !document.getElementById('conv').hidden);
    await page.evaluate(() => document.getElementById('openSettings').click());
    await click('.tab', 'Telegram'); await page.waitForSelector('.secbody .sec-row');
    await page.evaluate(() => [...document.querySelectorAll('.secbody .btn')].find((b) => /Найти чаты/.test(b.textContent)).click()); await page.waitForFunction(() => /Мой канал/.test(document.querySelector('.secbody').textContent));
    await page.screenshot({ path: 'test/shots/24-telegram.png' });
    await click('.tab', 'Локальная модель'); await page.waitForSelector('#locProg');
    assert.match(await page.$eval('.secbody', (e) => e.textContent), /без AVX[\s\S]*Включить маленькую модель[\s\S]*Проверка вашего ПК[\s\S]*Q9400[\s\S]*Qwen2\.5 0\.5B[\s\S]*рекомендуем[\s\S]*Qwen2\.5 7B[\s\S]*не подходит/);
    await page.screenshot({ path: 'test/shots/25-local-model.png' });
    await click('.tab', 'Мониторинг'); await page.waitForSelector('.mon-card');
    assert.match(await page.$eval('.secbody', (e) => e.textContent), /Groq[\s\S]*осталось \$8\.50[\s\S]*Подключить код райдер[\s\S]*Работает моделей: 7 из 18, с инструментами ПК: 5/);
    await page.screenshot({ path: 'test/shots/18-monitor.png' });
    await click('.tab', 'Диагностика'); await click('.secbody .btn.primary', 'Запустить проверку');
    await page.waitForFunction(() => /Без ключа[\s\S]*→ Вставьте ключ/.test(document.querySelector('.secbody').textContent));
    assert.match(await page.$eval('.secbody', (e) => e.textContent), /Последние ошибки[\s\S]*429/);
    await page.screenshot({ path: path.join(OUT, '21-diagnostics.png') });

    // безопасность: администратор и доступ к файлам
    await click('.tab', 'Безопасность'); await page.waitForSelector('.trow');
    await click('.seg button', 'Вся система');
    await page.evaluate(() => [...document.querySelectorAll('.sec-row')].find((r) => /от имени администратора/.test(r.textContent)).querySelector('.switch input').click());
    await page.waitForFunction(() => window.__log.some((l) => l[0] === 'set' && l[1].includes('allowAdmin')));
    const sets = (await log()).filter((l) => l[0] === 'set').map((l) => l[1]).join(' ');
    assert.ok(sets.includes('"fsScope":"anywhere"') && sets.includes('"allowAdmin":true'));
    await page.click('#closeSettings');

    // окно вопроса: варианты и свой вариант
    await page.evaluate(() => window.__ask({ callId: 'q1', question: 'Какой браузер использовать?', options: ['Opera GX', 'Chrome'] }));
    await page.waitForSelector('.overlay[data-q="q1"] .qopts');
    await page.screenshot({ path: path.join(OUT, '22-question.png') });
    await click('.overlay[data-q="q1"] .qopts .btn', 'Opera GX');
    assert.deepEqual((await log()).find((l) => l[0] === 'answer'), ['answer', 'q1', 'Opera GX']);
    assert.equal(await page.$('.overlay[data-q="q1"]'), null, 'окно закрылось');
    await page.evaluate(() => window.__ask({ callId: 'q2', question: 'Как назвать файл?', options: [] }));
    await page.type('.overlay[data-q="q2"] input', 'мой отчёт'); await page.keyboard.press('Enter');
    assert.deepEqual((await log()).filter((l) => l[0] === 'answer').pop(), ['answer', 'q2', 'мой отчёт']);
    await page.evaluate(() => window.__ask({ callId: 'q3', question: 'Пропустим?', options: ['Да'] }));
    await click('.overlay[data-q="q3"] .btns .btn', 'Пропустить');
    assert.deepEqual((await log()).filter((l) => l[0] === 'answer').pop(), ['answer', 'q3', '']);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('интерфейс: отдельное окно настроек открывается на нужном разделе', { skip: !puppeteer || !chrome, timeout: 60000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: chrome, args: ['--no-sandbox', '--allow-file-access-from-files'], headless: true, defaultViewport: { width: 1100, height: 760 } });
  try {
    const page = await browser.newPage(); const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.evaluateOnNewDocument(fs.readFileSync(path.join(__dirname, 'stub-api.js'), 'utf8'));
    await page.goto('file://' + path.join(__dirname, '..', 'src', 'renderer', 'index.html') + '#settings:agent');
    await page.waitForSelector('body.settings-window #settings:not([hidden]) .secbody');
    assert.match(await page.$eval('#paneTitle', (e) => e.textContent), /Агент/);
    assert.equal(await page.$eval('.app', (e) => getComputedStyle(e).display), 'none', 'чат в окне настроек скрыт');
    await page.screenshot({ path: path.join(OUT, '23-settings-window.png') });
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
