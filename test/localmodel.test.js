'use strict';
const test = require('node:test'); const assert = require('node:assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
const L = require('../src/core/localmodel');
const assets = ['llama-b1-bin-win-avx2-x64.zip', 'llama-b1-bin-win-avx-x64.zip', 'llama-b1-bin-win-noavx-x64.zip', 'llama-b1-bin-win-cuda-12.4-x64.zip', 'llama-b1-bin-win-vulkan-x64.zip', 'llama-b1-bin-win-arm64.zip', 'cudart-llama-bin-win-cuda-12.4-x64.zip'].map((name) => ({ name, browser_download_url: 'https://x/' + name }));
test('локальная модель: выбор сборки движка по процессору', () => {
  assert.match(L.pickEngineAsset(assets, { avx2: true, avx: true }).name, /avx2/); assert.match(L.pickEngineAsset(assets, { avx: true }).name, /win-avx-x64/);
  assert.match(L.pickEngineAsset(assets, {}).name, /noavx/);                                      // старый процессор (Core 2 Quad) → без AVX
  assert.match(L.pickEngineAsset(assets.filter((a) => !/noavx/.test(a.name)), {}) ? 'x' : 'none', /none/);
  assert.match(L.pickEngineAsset([{ name: 'llama-b2-bin-win-cpu-x64.zip' }], {}).name, /cpu-x64/);
});
test('локальная модель: каталог, аргументы сервера, скачивание с прогрессом, добавление файла', async () => {
  assert.ok(L.CATALOG.every((c) => /^https:\/\/huggingface\.co\/.+\.gguf$/.test(c.url) && c.file.endsWith('.gguf')));
  const a = L.serverArgs('m.gguf', 8099, 4); assert.deepEqual(a.slice(0, 2), ['-m', 'm.gguf']); assert.ok(a.includes('127.0.0.1') && a[a.indexOf('-t') + 1] === '3');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-')), chunks = [Buffer.from('abc'), Buffer.from('defg')]; let i = 0, prog = 0;
  const f = async () => ({ ok: true, status: 200, headers: { get: () => '7' }, body: { getReader: () => ({ read: async () => (i < chunks.length ? { done: false, value: new Uint8Array(chunks[i++]) } : { done: true }) }) } });
  const n = await L.downloadFile('https://x/y.gguf', path.join(dir, 'models', 'y.gguf'), { f, onProgress: () => { prog++; } });
  assert.equal(n, 7); assert.equal(fs.readFileSync(path.join(dir, 'models', 'y.gguf'), 'utf8'), 'abcdefg'); assert.ok(prog >= 1 && !fs.existsSync(path.join(dir, 'models', 'y.gguf.part')));
  await assert.rejects(L.downloadFile('https://x/z', path.join(dir, 'z'), { f: async () => ({ ok: false, status: 404 }) }), /404/);
  const lm = new L.Local({ dir, getCfg: () => ({}) }); const src = path.join(dir, 'my-model.gguf'); fs.writeFileSync(src, 'x');
  assert.equal(await lm.addFile(src), 'my-model.gguf'); assert.ok(lm.models().some((m) => m.name === 'my-model')); await assert.rejects(lm.addFile(path.join(dir, 'a.bin')), /gguf/);
  assert.equal(lm.state().engine, false);
});
