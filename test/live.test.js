'use strict';
// Live-окно (шар + голосовой цикл) в headless Chromium. Микрофон имитируется уровнем звука window.__level.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');

let puppeteer = null;
for (const base of [__dirname, '/opt/npm-tools/node_modules']) {
  try { puppeteer = createRequire(path.join(base, 'x.js'))('puppeteer-core'); if (puppeteer) break; } catch { /* дальше */ }
}
const chrome = process.env.CHROME_PATH || ['/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'].find((p) => fs.existsSync(p));
const OUT = process.env.SHOTS || path.join(__dirname, 'shots');

const MEDIA = `
  navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [{ stop() { window.__micClosed = (window.__micClosed || 0) + 1; } }] });
  window.MediaRecorder = class { static isTypeSupported() { return true; } constructor(s, o) { this.state = 'inactive'; this.mimeType = 'audio/webm'; }
    start() { this.state = 'recording'; } stop() { this.state = 'inactive'; this.ondataavailable && this.ondataavailable({ data: new Blob([new Uint8Array(5000)]) }); this.onstop && this.onstop(); } };
  window.__level = 0; window.__ttsMs = 60;
`;
const OVERRIDES = `
  window.api.voiceInfo = async () => (window.__noVoice ? { ok: false, reason: 'нет ключа' } : { ok: true, provider: 'Groq' });
  window.api.send = async ({ chatId, text, live }) => { window.__sent = (window.__sent || []).concat([{ text, live }]); window.__running = true; return { ok: true, title: text }; };
`;

test('Live: шар реагирует на звук, голосовой цикл, «да/нет» для подтверждений, прерывание, выключение микрофона', { skip: !puppeteer || !chrome, timeout: 90000 }, async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({ executablePath: chrome, args: ['--no-sandbox', '--allow-file-access-from-files'], headless: true, defaultViewport: { width: 370, height: 570 } });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.evaluateOnNewDocument(fs.readFileSync(path.join(__dirname, 'stub-api.js'), 'utf8'));
    await page.evaluateOnNewDocument(MEDIA);
    await page.evaluateOnNewDocument(OVERRIDES);
    await page.goto('file://' + path.join(__dirname, '..', 'src', 'live', 'live.html') + '?test=1');
    await page.waitForFunction(() => window.__live);
    const state = () => page.$eval('#stateText', (e) => e.dataset.state);
    const waitState = (s, ms = 5000) => page.waitForFunction((x) => document.getElementById('stateText').dataset.state === x, { timeout: ms }, s);
    const speech = async (text, ms = 500) => {   // «говорим»: уровень вверх, потом тишина → пауза завершает фразу
      await page.evaluate((t) => { window.__stt = t; window.__level = 0.6; }, text);
      await waitState('hearing');
      await new Promise((r) => setTimeout(r, ms));
      await page.evaluate(() => { window.__level = 0; });
    };
    // ширина «тела» шара по средней строке холста: показывает, насколько он вырос
    const orbWidth = () => page.evaluate(() => {
      const c = document.getElementById('orb'), d = c.getContext('2d').getImageData(0, c.height / 2, c.width, 1).data;
      let l = -1, r = -1; for (let x = 0; x < c.width; x++) if (d[x * 4 + 3] > 235) { if (l < 0) l = x; r = x; } return r - l;
    });

    assert.equal(await state(), 'idle');
    await page.evaluate(() => window.__live.start());
    await waitState('listening');
    await new Promise((r) => setTimeout(r, 700));
    const quiet = await orbWidth();
    await page.screenshot({ path: path.join(OUT, '14-live-listening.png') });

    // 1) шар растёт от громкости голоса
    await page.evaluate(() => { window.__level = 0.8; });
    await waitState('hearing');
    await new Promise((r) => setTimeout(r, 600));
    const loud = await orbWidth();
    await page.screenshot({ path: path.join(OUT, '15-live-hearing.png') });
    assert.ok(loud > quiet + 25, `шар должен вырасти от звука: тихо ${quiet}px, громко ${loud}px`);
    await page.evaluate(() => { window.__level = 0; });

    // 2) цикл: речь → распознавание → агент → ответ → озвучка → снова слушаем
    await waitState('transcribing', 4000).catch(() => {});
    await page.waitForFunction(() => (window.__sent || []).length === 1, { timeout: 5000 });
    let sent = await page.evaluate(() => window.__sent[0]);
    assert.equal(sent.live, true); assert.equal(sent.text, 'открой браузер и найди погоду');
    assert.equal(await state(), 'thinking');
    const chatId = await page.evaluate(() => window.__live.S.chatId);
    await page.evaluate((id) => {
      window.__emit({ chatId: id, type: 'status', text: 'Выполняю open_app…' });
      window.__emit({ chatId: id, type: 'assistant-start' });
      window.__emit({ chatId: id, type: 'assistant-delta', text: 'Открыл браузер. ' });
      window.__emit({ chatId: id, type: 'assistant-end', text: 'Открыл **браузер**. Смотрите: https://example.com ```код```' });
    }, chatId);
    await waitState('speaking');
    await page.screenshot({ path: path.join(OUT, '16-live-speaking.png') });
    await page.evaluate((id) => { window.__running = false; window.__emit({ chatId: id, type: 'done' }); }, chatId);
    await waitState('listening');
    const spoken = await page.evaluate(() => window.__spoken.join(' | '));
    assert.ok(/Открыл браузер/.test(spoken) && !/\*\*|https?:|```/.test(spoken), 'в озвучке нет разметки и ссылок: ' + spoken);
    assert.ok(/ссылка/.test(spoken) && /код опущен/.test(spoken));
    assert.match(await page.$eval('#youLine', (e) => e.textContent), /^Вы: /);

    // 3) подтверждение действия голосом
    await speech('открой оперу', 500);
    await page.waitForFunction(() => window.__sent.length === 2, { timeout: 5000 });
    await page.evaluate((id) => {
      window.__emit({ chatId: id, type: 'tool', callId: 'k1', name: 'open_app', state: 'pending' });
      window.__emit({ chatId: id, type: 'approval', callId: 'k1', name: 'open_app', category: 'gui', preview: 'Запустить программу: Opera GX' });
    }, chatId);
    await page.waitForSelector('#approve:not([hidden])');
    assert.match(await page.$eval('#askPreview', (e) => e.textContent), /Opera GX/);
    await page.screenshot({ path: path.join(OUT, '17-live-approval.png') });
    await waitState('listening');                      // после озвучки просьбы слушаем «да / нет»
    await speech('да, разрешаю', 500);
    await page.waitForFunction(() => window.__log.some((l) => l[0] === 'approve' && l[1] === 'k1'), { timeout: 5000 });
    assert.deepEqual((await page.evaluate(() => window.__log.find((l) => l[0] === 'approve'))), ['approve', 'k1', 'once']);
    assert.equal(await page.$eval('#approve', (e) => e.hidden), true);
    await page.evaluate((id) => { window.__emit({ chatId: id, type: 'tool', callId: 'k1', name: 'open_app', state: 'running' }); window.__emit({ chatId: id, type: 'done' }); }, chatId);

    // «нет» отклоняет
    await waitState('listening');
    await speech('запусти калькулятор', 500);
    await page.waitForFunction(() => window.__sent.length === 3, { timeout: 5000 });
    await page.evaluate((id) => window.__emit({ chatId: id, type: 'approval', callId: 'k2', name: 'open_app', category: 'gui', preview: 'Запустить: Калькулятор' }), chatId);
    await waitState('listening');
    await speech('нет, не надо', 500);
    await page.waitForFunction(() => window.__log.some((l) => l[0] === 'approve' && l[1] === 'k2'), { timeout: 5000 });
    assert.equal((await page.evaluate(() => window.__log.find((l) => l[0] === 'approve' && l[1] === 'k2')))[2], 'deny');
    await page.evaluate((id) => window.__emit({ chatId: id, type: 'done' }), chatId);

    // 4) прерывание ответа кликом по шару
    await waitState('listening');
    await page.evaluate(() => { window.__ttsMs = 5000; });
    await speech('расскажи длинную историю', 500);
    await page.waitForFunction(() => window.__sent.length === 4, { timeout: 5000 });
    await page.evaluate((id) => window.__emit({ chatId: id, type: 'assistant-end', text: 'Жил-был шар. Он очень любил слушать.' }), chatId);
    await waitState('speaking');
    await page.evaluate(() => { window.__log.length = 0; });
    await page.evaluate(() => window.__live.haltAll());
    await waitState('listening');
    assert.ok((await page.evaluate(() => window.__log)).some((l) => l[0] === 'stop'), 'удержание шара останавливает задачу');
    await page.click('#orb');
    assert.equal(await page.$eval('#badge', (e) => e.className + e.hidden), 'badge offfalse', 'клик: значок «микрофон выключен»');
    await page.click('#orb');
    assert.equal(await page.evaluate(() => window.__live.S.muted), false, 'второй клик включает микрофон');
    await page.evaluate(() => { window.__ttsMs = 60; window.__live.S.running = false; });

    // 5) отключение микрофона: громкий звук не распознаётся как речь
    await page.$eval('#muteBtn', (e) => e.click());
    assert.equal(await page.$eval('#stateText', (e) => e.textContent), 'Микрофон выключен');
    await page.evaluate(() => { window.__level = 0.9; });
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(await state(), 'idle');
    await page.evaluate(() => { window.__level = 0; });
    await page.$eval('#muteBtn', (e) => e.click()); await waitState('listening');

    // субтитры: кнопка CC показывает текст над шаром
    await page.$eval('#subsBtn', (e) => e.click());
    assert.ok(await page.$eval('#shell', (e) => e.classList.contains('subs')), 'кнопка субтитров включает их');
    await page.screenshot({ path: 'test/shots/17-live-subs.png' });
    await page.$eval('#subsBtn', (e) => e.click());
    assert.ok(!(await page.$eval('#shell', (e) => e.classList.contains('subs'))), 'повторный клик выключает субтитры');

    // 6) кнопки окна
    await page.$eval('#expandBtn', (e) => e.click());
    await page.$eval('#closeBtn', (e) => e.click());
    const log = await page.evaluate(() => window.__log.map((l) => l[0]));
    assert.ok(log.includes('liveExpand') && log.includes('closeLive'));
    assert.ok((await page.evaluate(() => window.__micClosed)) >= 1, 'микрофон освобождается при закрытии');
    assert.equal(await page.evaluate(() => window.__live.S.stream), null, 'поток микрофона сброшен');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('Live: без ключа для распознавания речи — понятная подсказка и переход в настройки', { skip: !puppeteer || !chrome, timeout: 30000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: chrome, args: ['--no-sandbox', '--allow-file-access-from-files'], headless: true, defaultViewport: { width: 370, height: 570 } });
  try {
    const page = await browser.newPage();
    await page.evaluateOnNewDocument(fs.readFileSync(path.join(__dirname, 'stub-api.js'), 'utf8'));
    await page.evaluateOnNewDocument(MEDIA); await page.evaluateOnNewDocument(OVERRIDES);
    await page.evaluateOnNewDocument('window.__noVoice = true;');
    await page.goto('file://' + path.join(__dirname, '..', 'src', 'live', 'live.html') + '?test=1');
    await page.waitForFunction(() => window.__live);
    await page.evaluate(() => window.__live.start());
    await page.waitForFunction(() => document.getElementById('stateText').dataset.state === 'error');
    assert.match(await page.$eval('#stateText', (e) => e.textContent), /Groq или OpenAI/);
    await page.$eval('#hint', (e) => e.click());
    assert.ok((await page.evaluate(() => window.__log)).some((l) => l[0] === 'liveExpand'));
  } finally { await browser.close(); }
});
