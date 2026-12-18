'use strict';
// Проверка «контракта» между интерфейсом, preload и main: именно такая ошибка (approve с двумя
// аргументами против объекта) раньше делала кнопки подтверждения нерабочими.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Module = require('module');

function loadPreload() {
  let exposed = null; const calls = [];
  const fake = {
    contextBridge: { exposeInMainWorld: (_n, api) => { exposed = api; } },
    ipcRenderer: { invoke: (ch, ...a) => { calls.push([ch, a]); return Promise.resolve(); }, on() {}, removeListener() {} },
    webUtils: { getPathForFile: (f) => '/x/' + f.name }, webFrame: { setZoomFactor() {} }
  };
  const p = require.resolve('../src/preload.js'); delete require.cache[p];
  const orig = Module._load;
  Module._load = function (r, ...rest) { return r === 'electron' ? fake : orig.call(this, r, ...rest); };
  try { require(p); } finally { Module._load = orig; }
  return { api: exposed, calls };
}

test('preload: approve отправляет объект {callId, decision}', async () => {
  const { api, calls } = loadPreload();
  await api.approve('call_1', 'once');
  assert.deepEqual(calls.at(-1), ['agent:approve', [{ callId: 'call_1', decision: 'once' }]]);
  await api.send({ chatId: 'c', text: 't' });
  assert.deepEqual(calls.at(-1), ['agent:send', [{ chatId: 'c', text: 't' }]]);
});

test('каждый вызов api.* в интерфейсе существует в preload, и каждый канал есть в main', () => {
  const { api } = loadPreload();
  const app = fs.readFileSync(path.join(__dirname, '../src/renderer/app.js'), 'utf8');
  const used = new Set([...app.matchAll(/\bapi\.(\w+)/g)].map((m) => m[1]));
  const missing = [...used].filter((n) => typeof api[n] !== 'function');
  assert.deepEqual(missing, [], 'в preload нет: ' + missing.join(', '));

  const pre = fs.readFileSync(path.join(__dirname, '../src/preload.js'), 'utf8');
  const main = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8');
  const channels = new Set([...pre.matchAll(/(?:invoke|on)\('([\w:]+)'\)/g), ...pre.matchAll(/invoke\('([\w:]+)',/g)].map((m) => m[1]));
  const handled = new Set([...main.matchAll(/ipcMain\.handle\('([\w:]+)'/g)].map((m) => m[1]));
  const events = new Set([...main.matchAll(/send\('([\w:]+)'/g)].map((m) => m[1]));
  const orphan = [...channels].filter((c) => !handled.has(c) && !events.has(c));
  assert.deepEqual(orphan, [], 'каналы без обработчика в main: ' + orphan.join(', '));
});
