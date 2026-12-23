'use strict';
// Локальная модель: движок llama.cpp (llama-server) и маленькие GGUF-модели. Скачивается из официальных источников,
// запускается по требованию на 127.0.0.1 и выключается через 10 минут простоя. Подходит для лёгких вопросов на старом ПК.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const { spawn, spawnSync } = require('child_process');

const HF = (repo, file) => `https://huggingface.co/${repo}/resolve/main/${file}`;
const CATALOG = [
  { id: 'qwen25-05b', params: 0.5, name: 'Qwen2.5 0.5B Instruct', note: 'самая лёгкая, для очень слабых ПК (простые ответы)', size: 400e6, file: 'qwen2.5-0.5b-instruct-q4_k_m.gguf', url: HF('Qwen/Qwen2.5-0.5B-Instruct-GGUF', 'qwen2.5-0.5b-instruct-q4_k_m.gguf') },
  { id: 'llama32-1b', params: 1, name: 'Llama 3.2 1B Instruct', note: 'небольшая и аккуратная', size: 810e6, file: 'Llama-3.2-1B-Instruct-Q4_K_M.gguf', url: HF('bartowski/Llama-3.2-1B-Instruct-GGUF', 'Llama-3.2-1B-Instruct-Q4_K_M.gguf') },
  { id: 'qwen25-15b', params: 1.5, name: 'Qwen2.5 1.5B Instruct', note: 'заметно умнее малышей', size: 1120e6, file: 'qwen2.5-1.5b-instruct-q4_k_m.gguf', url: HF('Qwen/Qwen2.5-1.5B-Instruct-GGUF', 'qwen2.5-1.5b-instruct-q4_k_m.gguf') },
  { id: 'qwen25-3b', params: 3, name: 'Qwen2.5 3B Instruct', note: 'хороший баланс ума и размера, неплохо понимает русский', size: 2100e6, file: 'qwen2.5-3b-instruct-q4_k_m.gguf', url: HF('Qwen/Qwen2.5-3B-Instruct-GGUF', 'qwen2.5-3b-instruct-q4_k_m.gguf') },
  { id: 'llama32-3b', params: 3, name: 'Llama 3.2 3B Instruct', note: 'сильна в английском и рассуждениях', size: 2020e6, file: 'Llama-3.2-3B-Instruct-Q4_K_M.gguf', url: HF('bartowski/Llama-3.2-3B-Instruct-GGUF', 'Llama-3.2-3B-Instruct-Q4_K_M.gguf') },
  { id: 'phi35-mini', params: 3.8, name: 'Phi-3.5 Mini Instruct', note: 'Microsoft: сильная логика и код для своего размера', size: 2390e6, file: 'Phi-3.5-mini-instruct-Q4_K_M.gguf', url: HF('bartowski/Phi-3.5-mini-instruct-GGUF', 'Phi-3.5-mini-instruct-Q4_K_M.gguf') },
  { id: 'mistral-7b', params: 7, name: 'Mistral 7B Instruct v0.3', note: 'тяжёлая: нужно много памяти', size: 4370e6, file: 'Mistral-7B-Instruct-v0.3-Q4_K_M.gguf', url: HF('bartowski/Mistral-7B-Instruct-v0.3-GGUF', 'Mistral-7B-Instruct-v0.3-Q4_K_M.gguf') },
  { id: 'qwen25-7b', params: 7, name: 'Qwen2.5 7B Instruct', note: 'тяжёлая: ум уровня больших онлайн-моделей прошлого года', size: 4680e6, file: 'Qwen2.5-7B-Instruct-Q4_K_M.gguf', url: HF('bartowski/Qwen2.5-7B-Instruct-GGUF', 'Qwen2.5-7B-Instruct-Q4_K_M.gguf') },
  { id: 'qwen25-coder-7b', params: 7, name: 'Qwen2.5 Coder 7B Instruct', note: 'тяжёлая, для программирования', size: 4680e6, file: 'Qwen2.5-Coder-7B-Instruct-Q4_K_M.gguf', url: HF('bartowski/Qwen2.5-Coder-7B-Instruct-GGUF', 'Qwen2.5-Coder-7B-Instruct-Q4_K_M.gguf') },
  { id: 'llama31-8b', params: 8, name: 'Llama 3.1 8B Instruct', note: 'тяжёлая: универсальная', size: 4920e6, file: 'Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf', url: HF('bartowski/Meta-Llama-3.1-8B-Instruct-GGUF', 'Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf') },
  { id: 'qwen25-14b', params: 14, name: 'Qwen2.5 14B Instruct', note: 'очень тяжёлая: для мощных ПК с 16+ ГБ памяти', size: 8990e6, file: 'Qwen2.5-14B-Instruct-Q4_K_M.gguf', url: HF('bartowski/Qwen2.5-14B-Instruct-GGUF', 'Qwen2.5-14B-Instruct-Q4_K_M.gguf') }
];
const RELEASE_API = 'https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=15';   // не /latest: в релизах vX.Y.Z нет сборок

// Какую сборку движка брать: по возможностям процессора (на старых без AVX есть сборка noavx)
function pickEngineAsset(assets, feats = {}) {
  const ok = (a) => /win/i.test(a.name) && /x64/i.test(a.name) && /\.zip$/i.test(a.name) && !/cuda|cudart|vulkan|hip|sycl|opencl|openblas|arm|rocm|kompute|musa/i.test(a.name);
  const list = assets.filter(ok);
  const order = feats.avx2 ? [/win-avx2-x64/, /win-cpu-x64/, /win-avx-x64/, /win-noavx-x64/] : feats.avx ? [/win-avx-x64/, /win-cpu-x64/, /win-noavx-x64/] : [/win-noavx-x64/, /win-cpu-x64/];
  for (const re of order) { const a = list.find((x) => re.test(x.name)); if (a) return a; }
  return null;
}

function cpuFeatures() {
  if (process.platform !== 'win32') return { avx: true, avx2: true, sse42: true };
  try {
    const script = "Add-Type 'using System.Runtime.InteropServices; public class PF{[DllImport(\"kernel32.dll\")] public static extern bool IsProcessorFeaturePresent(int f);}'; Write-Output ([PF]::IsProcessorFeaturePresent(39)); Write-Output ([PF]::IsProcessorFeaturePresent(40)); Write-Output ([PF]::IsProcessorFeaturePresent(38))";
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', timeout: 15000, windowsHide: true });
    const v = String(r.stdout || '').split(/\r?\n/).map((x) => /true/i.test(x));
    return { avx: !!v[0], avx2: !!v[1], sse42: !!v[2] };
  } catch { return { avx: false, avx2: false, sse42: false }; }
}

async function downloadFile(url, dest, { onProgress, signal, f = fetch } = {}) {
  const r = await f(url, { signal, redirect: 'follow', headers: { 'User-Agent': 'Jarvis' } });
  if (!r.ok) throw new Error(`Не удалось скачать (${r.status}): ${String(url).replace(/^https?:\/\//, '').slice(0, 60)}`);
  const total = +(r.headers && r.headers.get ? r.headers.get('content-length') : 0) || 0, part = dest + '.part';
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  const out = fs.createWriteStream(part); let done = 0, last = 0;
  try {
    if (r.body && r.body.getReader) {
      const reader = r.body.getReader();
      for (;;) { const { done: d, value } = await reader.read(); if (d) break; if (!out.write(Buffer.from(value))) await new Promise((res) => out.once('drain', res)); done += value.length; if (onProgress && Date.now() - last > 250) { last = Date.now(); onProgress(done, total); } }
    } else { const buf = Buffer.from(await r.arrayBuffer()); out.write(buf); done = buf.length; }
    await new Promise((res, rej) => { out.end((e) => (e ? rej(e) : res())); });
  } catch (e) { try { out.destroy(); await fsp.rm(part, { force: true }); } catch { /* ок */ } throw e; }
  if (onProgress) onProgress(done, total || done);
  await fsp.rename(part, dest); return done;
}

function findFile(dir, re, depth = 0) {
  if (depth > 4 || !fs.existsSync(dir)) return '';
  for (const x of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, x.name); if (x.isFile() && re.test(x.name)) return p; }
  for (const x of fs.readdirSync(dir, { withFileTypes: true })) if (x.isDirectory()) { const r = findFile(path.join(dir, x.name), re, depth + 1); if (r) return r; }
  return '';
}
const serverArgs = (model, port, cores = os.cpus().length) => ['-m', model, '--host', '127.0.0.1', '--port', String(port), '-c', '4096', '-t', String(Math.max(1, cores - 1)), '-ngl', '0'];

class Local {
  constructor({ dir, getCfg, killTree, f = fetch }) { this.dir = dir; this.getCfg = getCfg; this.killTree = killTree || ((p) => p.kill()); this.f = f; this.proc = null; this.idle = null; this.starting = null; this.last = ''; this.ac = null; }
  get engineDir() { return path.join(this.dir, 'engine'); }
  get modelsDir() { return path.join(this.dir, 'models'); }
  exe() { return findFile(this.engineDir, /^llama-server(\.exe)?$/i); }
  models() { try { return fs.readdirSync(this.modelsDir).filter((x) => /\.gguf$/i.test(x)).map((file) => ({ file, name: file.replace(/\.gguf$/i, ''), size: fs.statSync(path.join(this.modelsDir, file)).size })); } catch { return []; } }
  state() { return { engine: !!this.exe(), models: this.models(), running: !!this.proc && !this.proc.killed, last: this.last, catalog: CATALOG.map((c) => ({ ...c, have: this.models().some((m) => m.file === c.file) })) }; }
  cancel() { if (this.ac) this.ac.abort(); }
  async installEngine(progress) {
    this.ac = new AbortController(); const signal = this.ac.signal; const feats = cpuFeatures();
    progress({ stage: 'engine', text: 'Ищу свежую версию движка llama.cpp…' });
    const res = await this.f(RELEASE_API, { headers: { 'User-Agent': 'Jarvis', accept: 'application/vnd.github+json' }, signal });
    const list = await res.json();
    if (!Array.isArray(list)) throw new Error(`GitHub не отдал список версий движка (${res.status}). Попробуйте позже`);
    const rel = list.find((r) => pickEngineAsset(r.assets || [], feats)) || list[0] || {};
    const asset = pickEngineAsset(rel.assets || [], feats); if (!asset) throw new Error('Не нашёл подходящую сборку движка для Windows (' + (rel.tag_name || '?') + ')');
    const zip = path.join(this.dir, 'engine.zip');
    await downloadFile(asset.browser_download_url, zip, { signal, f: this.f, onProgress: (d, t) => progress({ stage: 'engine', text: `Скачиваю движок (${asset.name})`, done: d, total: t }) });
    progress({ stage: 'engine', text: 'Распаковываю…' });
    await fsp.rm(this.engineDir, { recursive: true, force: true }); await fsp.mkdir(this.engineDir, { recursive: true });
    const AdmZip = require('adm-zip'), z = new AdmZip(zip);
    for (const e of z.getEntries()) { if (e.isDirectory) continue; const dest = path.join(this.engineDir, e.entryName); if (path.relative(this.engineDir, dest).startsWith('..')) continue; await fsp.mkdir(path.dirname(dest), { recursive: true }); await fsp.writeFile(dest, e.getData()); }
    await fsp.rm(zip, { force: true });
    if (!this.exe()) throw new Error('В архиве нет llama-server'); return asset.name;
  }
  async downloadModel(id, progress) {
    const m = CATALOG.find((x) => x.id === id); if (!m) throw new Error('Неизвестная модель');
    this.ac = new AbortController();
    await downloadFile(m.url, path.join(this.modelsDir, m.file), { signal: this.ac.signal, f: this.f, onProgress: (d, t) => progress({ stage: 'model', text: `Скачиваю ${m.name}`, done: d, total: t || m.size }) });
    return m.file;
  }
  async downloadUrl(url, progress) {                  // любая прямая ссылка на .gguf (например, со страницы модели на Hugging Face)
    let u; try { u = new URL(String(url).trim().replace('/blob/', '/resolve/')); } catch { throw new Error('Это не ссылка'); }
    if (u.protocol !== 'https:' || !/\.gguf$/i.test(u.pathname)) throw new Error('Нужна прямая https-ссылка на файл .gguf');
    const file = decodeURIComponent(path.basename(u.pathname)).replace(/[^\w.\-]+/g, '_'); this.ac = new AbortController();
    await downloadFile(u.href, path.join(this.modelsDir, file), { signal: this.ac.signal, f: this.f, onProgress: (d, t) => progress({ stage: 'model', text: `Скачиваю ${file}`, done: d, total: t }) }); return file;
  }
  async addFile(src) {
    if (!/\.gguf$/i.test(src)) throw new Error('Нужен файл модели в формате .gguf');
    await fsp.mkdir(this.modelsDir, { recursive: true }); const dest = path.join(this.modelsDir, path.basename(src));
    if (path.resolve(src) !== path.resolve(dest)) await fsp.copyFile(src, dest); return path.basename(dest);
  }
  async removeModel(file) { await this.stop(); await fsp.rm(path.join(this.modelsDir, path.basename(file)), { force: true }); }
  touch() { clearTimeout(this.idle); this.idle = setTimeout(() => this.stop(), 10 * 60000); if (this.idle.unref) this.idle.unref(); }
  async stop() { clearTimeout(this.idle); const p = this.proc; this.proc = null; if (p) { try { this.killTree(p); } catch { /* уже закрыт */ } } }
  async health(port) { try { const r = await this.f(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2500) }); return r.ok; } catch { return false; } }
  async ensureRunning(emit) {
    const cfg = this.getCfg(), port = cfg.port || 8099;
    if (this.proc && await this.health(port)) { this.touch(); return port; }
    if (this.starting) return this.starting;
    this.starting = (async () => {
      const exe = this.exe(), model = path.join(this.modelsDir, cfg.model || '');
      if (!exe) throw new Error('Движок локальной модели не установлен (Настройки → Локальная модель)');
      if (!cfg.model || !fs.existsSync(model)) throw new Error('Не выбрана модель (Настройки → Локальная модель)');
      await this.stop(); if (emit) emit({ type: 'status', text: 'Запускаю локальную модель (может занять до минуты)…' });
      const p = spawn(exe, serverArgs(model, port), { cwd: path.dirname(exe), windowsHide: true }); this.proc = p; let err = '';
      p.stderr && p.stderr.on('data', (d) => { err = (err + d).slice(-600); this.last = err; }); p.on('exit', () => { if (this.proc === p) this.proc = null; });
      const t0 = Date.now();
      while (Date.now() - t0 < 180000) { if (!this.proc) throw new Error('Локальная модель не запустилась: ' + (err.split('\n').filter(Boolean).pop() || 'процесс закрылся')); if (await this.health(port)) { this.touch(); return port; } await new Promise((r) => setTimeout(r, 1000)); }
      await this.stop(); throw new Error('Локальная модель не загрузилась за 3 минуты (мало памяти?)');
    })().finally(() => { this.starting = null; });
    return this.starting;
  }
  async test(emit) {
    const port = await this.ensureRunning(emit), t0 = Date.now();
    const r = await this.f(`http://127.0.0.1:${port}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'local', messages: [{ role: 'user', content: 'Скажи «привет» одним коротким предложением.' }], max_tokens: 40 }), signal: AbortSignal.timeout(120000) });
    const j = await r.json(); this.touch();
    return { text: (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content || '').trim(), ms: Date.now() - t0 };
  }
}
module.exports = { Local, CATALOG, pickEngineAsset, cpuFeatures, downloadFile, serverArgs, findFile };
