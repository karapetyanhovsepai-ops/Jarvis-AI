'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const electron = require('electron');
const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, clipboard, desktopCapturer, screen, Menu } = electron;

const { Store } = require('./core/store');
const { PRESETS, GROUPS, byId } = require('./core/presets');
const { listModels, checkModel, transcribe } = require('./core/providers');
const { createTools, workspaceRoot, protect } = require('./core/tools');
const { Log } = require('./core/log');
const skillsLib = require('./core/skills');
const memoryLib = require('./core/memory');
const { createRedactor } = require('./core/redact');
const { askUserTool, settingsTools } = require('./core/extras');
const { McpManager, parseMcpConfig, MCP_CATALOG } = require('./core/mcp');
const { runDiagnostics, formatReport } = require('./core/diag');
const cloud = require('./core/cloud');
const { execFile } = require('child_process');
const { runAgent } = require('./core/agent');
const { loginOpenRouter } = require('./core/oauth');
const { classify, rank, isSimpleCommand, power } = require('./core/router');
const pinsLib = require('./core/pins');
const { chatToMarkdown } = require('./core/export');
const backup = require('./core/backup');
const ghSkills = require('./core/ghskills');
const tts = require('./core/tts');
const quota = require('./core/quota');
const { Health } = require('./core/health');
const { Local } = require('./core/localmodel');
const detectLib = require('./core/detect');
const schedLib = require('./core/scheduler');
const tg = require('./core/telegram');
const { createOverlay } = require('./core/overlay');
const repokit = require('./core/repokit');

app.setName('Jarvis');
app.setPath('userData', path.join(app.getPath('appData'), 'Orbit'));   // папка данных прежняя: настройки и чаты не теряются
if (!app.requestSingleInstanceLock()) { app.quit(); }

let win = null, settingsWin = null;
// «Слабый ПК»: аппаратное ускорение отключается до старта окон, поэтому настройка читается из файла напрямую
let GPU_OFF = false;
try { if (JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'settings.json'), 'utf8')).perf?.disableGpu) { app.disableHardwareAcceleration(); GPU_OFF = true; } } catch { /* нет файла — ускорение включено */ }
const store = new Store(app.getPath('userData'), {
  encrypt: (s) => (s && safeStorage.isEncryptionAvailable() ? 'enc:' + safeStorage.encryptString(s).toString('base64') : s),
  decrypt: (s) => {
    if (!s || !s.startsWith('enc:')) return s || '';
    try { return safeStorage.decryptString(Buffer.from(s.slice(4), 'base64')); } catch { return ''; }
  }
});
let settings = null;
const chats = new Map();            // id -> chat (в памяти, пока приложение открыто)
const sessionAllowed = new Set();
const runs = new Map();             // chatId -> { chatId, ac, pending: Map<callId, resolve> }: несколько агентов работают одновременно
let checkAc = null;
let loginAc = null;
let clipTimer = null;

let liveWin = null;
const send = (ch, data) => {
  if (win && !win.isDestroyed()) win.webContents.send(ch, data);
  if (settingsWin && !settingsWin.isDestroyed() && ['settings:changed', 'settings:push', 'mcp:update', 'check:update', 'clipboard:key', 'local:progress'].includes(ch)) settingsWin.webContents.send(ch, data);
  if (liveWin && !liveWin.isDestroyed() && ch === 'agent:event') liveWin.webContents.send(ch, data);
};
let pushT = null, lastPush = '';
const NOISY = ['usage', 'ledger', 'ledgerChat', 'skillStats', 'schedules'];
const stripNoisy = (o) => { const c = { ...o }; for (const k of NOISY) delete c[k]; return c; };
function broadcast(ch, data) { for (const w of [win, settingsWin]) { try { if (w && !w.isDestroyed()) w.webContents.send(ch, data); } catch { /* окно закрыто */ } } }
const persist = () => {
  store.saveSettings(settings);
  clearTimeout(pushT);                                  // окна синхронизируются, когда изменились настройки (не просто счётчики расхода)
  pushT = setTimeout(() => { try { const h = JSON.stringify(stripNoisy(publicSettings())); if (h !== lastPush) { lastPush = h; send('settings:push', { settings: publicSettings(), workspace: workspaceRoot(settings) }); } } catch { /* до загрузки настроек */ } }, 300);
  if (pushT.unref) pushT.unref();
};
const openExternal = async (url) => {
  if (!/^https?:\/\//i.test(url)) throw new Error('Разрешены только http/https');
  await shell.openExternal(url);
};

async function takeScreenshot() {
  const d = screen.getPrimaryDisplay();
  const sf = d.scaleFactor || 1;
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: Math.round(d.size.width * sf), height: Math.round(d.size.height * sf) } });
  const src = sources.find((s) => s.display_id === String(d.id)) || sources[0];
  if (!src) throw new Error('экран недоступен');
  let img = src.thumbnail;
  if (img.getSize().width > 1280) img = img.resize({ width: 1280, quality: 'good' });   // меньше картинка — быстрее ответ модели
  const size = img.getSize();
  return { mime: 'image/jpeg', b64: img.toJPEG(70).toString('base64'), width: size.width, height: size.height, realWidth: d.size.width, realHeight: d.size.height };
}

const userData = app.getPath('userData');
protect(userData);                                   // агент не может читать настройки с ключами, чаты и журнал приложения
const log = new Log(userData);
const skillsDir = path.join(userData, 'skills');
const memoryDir = path.join(userData, 'memory');
const getSkills = () => (!settings || settings.skillsEnabled === false ? [] : skillsLib.scanSkills([skillsDir]).filter((s) => !(settings.skillsDisabled || []).includes(s.id)));

let overlay = null;                                  // «курсоры агентов» на экране (создаётся после запуска приложения)
const installSkillsFromUrl = async (url) => {
  const found = await ghSkills.find(url);
  if (!found.length) return { ok: false, added: 0, error: 'SKILL.md не найден в репозитории' };
  const tmp = path.join(app.getPath('temp'), 'orbit-skills'); let added = 0; const errors = []; const names = [];
  for (const it of found) {
    try {
      const dirs = it.kind === 'zip' ? await ghSkills.downloadZip(it, tmp) : [await ghSkills.download(it, tmp)];
      for (const d of dirs) { try { const res = await skillsLib.importSkill(d, skillsDir); added++; names.push(res.name); } catch (e) { errors.push(`${path.basename(d)}: ${e.message}`); } }
    } catch (e) { errors.push(`${it.name}: ${e.message}`); }
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  return { ok: true, added, names, errors };
};
const tools = createTools({
  getSettings: () => settings, openExternal, screenshot: takeScreenshot, trash: (p) => shell.trashItem(p), onAct: (e) => overlay && overlay.act(e),
  extra: [
    askUserTool(),
    ...skillsLib.skillTools(getSkills, (s) => { const st = (settings.skillStats ||= {}); const c = (st[s.id] ||= { n: 0, last: 0 }); c.n++; c.last = Date.now(); persist(); }),
    ...memoryLib.memoryTools(() => memoryDir),
    ...settingsTools(makeSettingsApi()),
    ...repokit.repoTools({ inspect: (u) => repokit.inspectRepo(u), installSkills: installSkillsFromUrl })
  ]
});
const mcpMgr = new McpManager(tools, { onChange: () => send('mcp:update', mcpState()) });
process.on('uncaughtException', (e) => log.error('main', e.stack || e.message));
process.on('unhandledRejection', (e) => log.error('main', String(e && e.stack || e)));

// ---------- изменение настроек самим агентом: белый список, журнал, откат ----------
const bool = (v) => (typeof v === 'boolean' ? v : undefined);
const oneOf = (...xs) => (v) => (xs.includes(v) ? v : undefined);
const num = (lo, hi) => (v) => (Number.isFinite(+v) && v !== '' && v !== null ? Math.min(hi, Math.max(lo, Math.round(+v))) : undefined);
const frac = (lo, hi) => (v) => (Number.isFinite(+v) && v !== '' && v !== null ? Math.min(hi, Math.max(lo, Math.round(+v * 100) / 100)) : undefined);
const SETTABLE = {
  language: oneOf('auto', 'ru', 'en'), reasoning: oneOf('auto', 'off', 'low', 'medium', 'high'), accent: oneOf('violet', 'blue', 'green', 'orange', 'pink'),
  fontSize: oneOf('sm', 'md', 'lg'), sendKey: oneOf('enter', 'ctrl-enter'), fastFinish: bool, notify: bool, stream: bool, failover: bool, smartTools: bool,
  memoryEnabled: bool, skillsEnabled: bool, skillsAuto: bool, redactSecrets: bool, maxSteps: num(5, 100), stepTimeoutSec: num(20, 600), commandTimeoutSec: num(5, 600), retryRounds: num(0, 5), maxTokens: num(256, 64000),
  temperature: (v) => (v === null ? null : Number.isFinite(+v) && v !== '' ? Math.min(2, Math.max(0, +v)) : undefined),
  customInstructions: (v) => (typeof v === 'string' ? v.slice(0, 4000) : undefined),
  'auto.enabled': bool, 'auto.prefer': oneOf('balanced', 'free', 'quality'), 'auto.orbitForSimple': bool, 'live.speak': bool,
  'live.rate': (v) => (Number.isFinite(+v) ? Math.min(2, Math.max(0.5, +v)) : undefined), 'live.pauseMs': num(500, 3000),
  'avatar.enabled': bool,
  'avatar.figure': oneOf('keeper', 'visitor', 'sprout', 'sentinel', 'lantern', 'flame', 'warden'),
  'avatar.head': oneOf('', 'small', 'capsule', 'big', 'block', 'pebble', 'drop', 'dome', 'loaf'),
  'avatar.body': oneOf('', 'mountain', 'column', 'square', 'longneck', 'slight', 'shrug', 'taper'),
  'avatar.restingMood': oneOf('calm', 'warm', 'curious', 'unsure', 'delighted', 'startled', 'angry', 'deflated', 'docile', 'disdainful', 'neutral'),
  'avatar.expressiveness': frac(0, 1),
  'avatar.spikiness': frac(0, 1),
  'avatar.followPointer': bool,
  'avatar.ballWhileWorking': bool,
  'avatar.showInWelcome': bool,
  'avatar.showInHeader': bool,
  'avatar.showInMessages': bool,
  'avatar.liveMode': oneOf('visi', 'orb'),
  'avatar.liveFraming': oneOf('face', 'bust'),
  'avatar.liveCircleStyle': oneOf('glow', 'clean', 'minimal')
};
const flat = (o, pre = '', out = {}) => { for (const [k, v] of Object.entries(o || {})) (v && typeof v === 'object' && !Array.isArray(v) ? flat(v, pre + k + '.', out) : (out[pre + k] = v)); return out; };
const getPath = (o, p) => p.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
const setPath = (o, p, v) => { const ks = p.split('.'); const last = ks.pop(); const t = ks.reduce((a, k) => (a[k] ??= {}), o); t[last] = v; };
const auditFile = path.join(userData, 'settings-audit.json');
const readAudit = () => { try { return JSON.parse(fs.readFileSync(auditFile, 'utf8')); } catch { return []; } };
function makeSettingsApi() {
  const check = (patch) => {
    const f = flat(patch); const ok = {}, bad = [];
    for (const [k, v] of Object.entries(f)) { const fn = SETTABLE[k]; const nv = fn ? fn(v) : undefined; if (nv === undefined) bad.push(k); else ok[k] = nv; }
    return { ok, bad };
  };
  return {
    preview(patch) {
      const { ok, bad } = check(patch);
      return Object.entries(ok).map(([k, v]) => `${k}: ${JSON.stringify(getPath(settings, k))} → ${JSON.stringify(v)}`).concat(bad.map((k) => `✘ ${k}: недоступно агенту или неверное значение`)).join('\n') || '(нет изменений)';
    },
    apply(patch) {
      const { ok, bad } = check(patch);
      if (bad.length) return `ERROR: cannot change: ${bad.join(', ')} (allowed keys: ${Object.keys(SETTABLE).join(', ')})`;
      const before = {}; for (const [k, v] of Object.entries(ok)) { before[k] = getPath(settings, k); setPath(settings, k, v); }
      const id = crypto.randomBytes(3).toString('hex');
      fs.writeFileSync(auditFile, JSON.stringify([...readAudit(), { id, time: Date.now(), before, after: ok }].slice(-50), null, 1));
      persist(); send('settings:changed', publicSettings()); if (typeof pushLive === 'function') pushLive();
      return `Applied (audit id ${id}): ${Object.keys(ok).join(', ')}`;
    },
    revert(id) {
      const e = readAudit().find((x) => x.id === id); if (!e) return 'ERROR: no such audit id';
      for (const [k, v] of Object.entries(e.before)) setPath(settings, k, v);
      persist(); send('settings:changed', publicSettings()); if (typeof pushLive === 'function') pushLive(); return `Reverted ${id}: ${Object.keys(e.before).join(', ')}`;
    },
    list() { const a = readAudit().slice(-10).reverse(); return a.length ? a.map((e) => `${e.id} ${new Date(e.time).toISOString()} ${Object.keys(e.after).join(', ')}`).join('\n') : '(no changes yet)'; }
  };
}

// ---------- вспомогательное ----------

function publicProvider(p) {
  const { apiKey, ...rest } = p;
  return { ...rest, hasKey: !!apiKey, keyHint: apiKey ? '••••' + apiKey.slice(-4) : '' };
}
const publicSettings = () => ({ ...settings, providers: settings.providers.map(publicProvider), live: { ...settings.live, elevenKey: settings.live.elevenKey ? '•••' : '' }, telegram: { ...settings.telegram, token: settings.telegram.token ? '•••' : '' } });
const findProvider = (id) => settings.providers.find((p) => p.id === id);
const getChat = (id) => {
  if (!chats.has(id)) { const c = store.getChat(id); if (c) { c.pins ||= []; chats.set(id, c); } }
  return chats.get(id) || null;
};
const ensureChat = (id) => {
  let c = getChat(id);
  if (!c) { c = { id, title: 'Новый чат', updated: Date.now(), history: [], pins: [] }; chats.set(id, c); }
  return c;
};

function uniqueName(base) {
  const names = new Set(settings.providers.map((p) => p.name));
  if (!names.has(base)) return base;
  for (let i = 2; ; i++) if (!names.has(`${base} ${i}`)) return `${base} ${i}`;
}

// Встроенный бесплатный провайдер: работает без ключа сразу после установки.
function ensureOrbit() {
  // Jarvis Free один: лишние копии (после старых версий) склеиваем.
  const orbits = settings.providers.filter((p) => p.presetId === 'orbit');
  if (orbits.length > 1) {
    const keep = orbits[0];
    settings.providers = settings.providers.filter((p) => p.presetId !== 'orbit' || p === keep);
    if (!findProvider(settings.activeProviderId)) settings.activeProviderId = keep.id;
    persist();
  }
  if (settings.orbitDismissed || settings.providers.some((p) => p.presetId === 'orbit')) return;
  const preset = byId('orbit');
  const p = { id: 'orbit' + crypto.randomBytes(3).toString('hex'), presetId: 'orbit', name: 'Jarvis Free', kind: 'openai', baseUrl: preset.baseUrl, apiKey: '', model: 'orbit', models: [{ id: 'orbit', name: 'orbit', free: true, toolsHint: true }], connected: true, error: '' };
  settings.providers.unshift(p);
  if (!settings.activeProviderId) settings.activeProviderId = p.id;
  persist();
}

// Один и тот же провайдер можно подключать сколько угодно раз (разные аккаунты и ключи).
function upsertProvider(input) {
  let p = input.id && findProvider(input.id);
  if (!p && input.presetId === 'orbit') p = settings.providers.find((x) => x.presetId === 'orbit');   // Jarvis Free один
  const preset = byId(input.presetId);
  if (!p) {
    p = { id: crypto.randomBytes(6).toString('hex'), presetId: input.presetId || 'custom', name: '', kind: 'openai', baseUrl: '', apiKey: '', model: '', models: [], connected: null, error: '' };
    if (preset) { p.kind = preset.kind; p.baseUrl = preset.baseUrl; }
    p.name = uniqueName(String(input.name || preset?.name || 'Провайдер').trim());
    settings.providers.push(p);
    delete input.name;
  }
  for (const k of ['name', 'kind', 'baseUrl', 'model']) if (input[k] !== undefined && String(input[k]).trim()) p[k] = String(input[k]).trim();
  if (input.baseUrl !== undefined && (p.presetId === 'custom' || /\/(chat\/completions|completions|models|messages)\/?$|\s/.test(String(input.baseUrl)))) { const n = detectLib.normalizeUrl(input.baseUrl); if (n) p.baseUrl = n; }   // «вставил ссылку на эндпоинт» — чиним
  if (['bearer', 'x-api-key', 'api-key', 'none'].includes(input.authStyle)) p.authStyle = input.authStyle;
  if (Array.isArray(input.manualModels)) p.manualModels = input.manualModels.map((x) => String(x).trim()).filter(Boolean).slice(0, 50);
  if (input.apiKey !== undefined) p.apiKey = String(input.apiKey).trim();
  if (input.autoInclude !== undefined) p.autoInclude = !!input.autoInclude;
  if (!settings.activeProviderId) settings.activeProviderId = p.id;
  // Подключили настоящего провайдера, а активным был встроенный Jarvis Free — переходим на настоящего.
  const act = findProvider(settings.activeProviderId);
  if (p.presetId !== 'orbit' && act && act.presetId === 'orbit' && p.apiKey) settings.activeProviderId = p.id;
  return p;
}

async function refreshModels(p) {
  const r = await listModels(p);
  p.connected = !r.error;
  p.error = r.error;
  p.checkedAt = Date.now();
  if (!r.error) {
    const prev = new Map((p.models || []).map((m) => [m.id, m]));
    p.models = r.models.map((m) => ({ ...m, check: prev.get(m.id)?.check }));
    if (!p.model || !p.models.some((m) => m.id === p.model)) {
      const best = p.models.find((m) => m.check?.ok && m.check.tools) || p.models.find((m) => m.check?.ok) || null;
      if (best) p.model = best.id;
    }
  }
  persist();
  return p;
}

// Кандидаты для запуска: основной + запасные (другой аккаунт или модель).
function buildCandidates(text, images, override) {
  const active = findProvider(settings.activeProviderId);
  const tier = classify(text, { hasImages: !!(images && images.length) }).tier;
  // Уровень рассуждения: явная настройка или (в авто-режиме) по сложности задачи.
  const effort = (() => { const s = settings.reasoning || 'auto'; return s !== 'auto' ? s : (settings.auto?.enabled ? { light: 'low', normal: 'low', heavy: 'medium' }[tier] : ''); })();
  const mk = (p, model, reason) => {
    const chk = (p.models || []).find((x) => x.id === model)?.check;
    return { provider: { ...p, model, reasoning: effort, noTools: !!(chk && chk.ok && chk.tools === false) }, label: `${p.name} · ${model}`, reason };
  };
  const list = [];
  let note = '';
  if (override) { const op = findProvider(override.providerId), om = override.model || (op && op.model); if (op && om) return { list: [mk(op, om, 'агент')], note: '' }; }
  if (settings.auto?.enabled) {
    const task = classify(text, { hasImages: !!(images && images.length) });
    const smart = smartAuto();
    for (const c of rank(settings, task, smart ? { recent: recentUse(), health: { cooling: (a, b) => health.cooling(a, b), headroom: headroomOf, okRate: (a, b) => health.okRate(a, b) } } : {}).slice(0, 6)) list.push(mk(c.provider, c.model, `авто: ${task.reason}${c.why ? ' · ' + c.why : ''}`));
    if (!list.length) note = 'Авто-режим: нет проверенных рабочих моделей — использую выбранную. Проверьте модели в настройках провайдера.';
  }
  if (!list.length && active && active.model) {
    list.push(mk(active, active.model, ''));
    if (settings.failover !== false) {
      for (const p of settings.providers) {
        if (p.id === active.id || p.presetId !== active.presetId || p.connected === false) continue;
        if (byId(p.presetId)?.needsKey !== false && !p.apiKey) continue;
        const model = (p.models || []).some((m) => m.id === active.model) ? active.model : p.model;
        if (model) list.push(mk(p, model, 'резервный аккаунт'));
      }
    }
  } else if (list.length && active && active.model && !list.some((c) => c.provider.id === active.id && c.provider.model === active.model)) {
    list.push(mk(active, active.model, 'выбранная модель'));
  }
  // Последний шанс: встроенный бесплатный Jarvis, если все остальные не ответили.
  const orbit = settings.providers.find((p) => p.presetId === 'orbit');
  if (orbit && settings.failover !== false && !list.some((c) => c.provider.id === orbit.id)) list.push(mk(orbit, 'orbit', 'запасной: Jarvis Free'));
  return { list, note };
}

// ---------- IPC: состояние и провайдеры ----------

ipcMain.handle('state:get', () => ({
  presets: PRESETS, groups: GROUPS, settings: publicSettings(), chats: store.listChats(), running: [...runs.keys()], platform: process.platform,
  workspace: workspaceRoot(settings)
}));

ipcMain.handle('provider:detect', async (_e, { url, key } = {}) => { try { return await detectLib.detect({ url, key, presets: PRESETS }); } catch (e) { return { ok: false, reason: 'error', message: 'Ошибка проверки: ' + e.message, tried: [] }; } });
ipcMain.handle('provider:save', (_e, input) => { const p = upsertProvider({ ...input }); persist(); return publicProvider(p); });

ipcMain.handle('provider:delete', (_e, id) => {
  if (findProvider(id)?.presetId === 'orbit') settings.orbitDismissed = true;
  settings.providers = settings.providers.filter((p) => p.id !== id);
  if (settings.activeProviderId === id) settings.activeProviderId = settings.providers[0]?.id || '';
  if (settings.voice?.providerId === id) settings.voice.providerId = '';
  persist(); return publicSettings();
});

ipcMain.handle('provider:setActive', (_e, { id, model }) => {
  const p = findProvider(id); if (!p) return publicSettings();
  if (model) p.model = model;
  settings.activeProviderId = id; persist(); return publicSettings();
});

ipcMain.handle('provider:models', async (_e, id) => {
  const p = findProvider(id); if (!p) return null;
  await refreshModels(p);
  return publicProvider(p);
});

const health = new Health();                       // память авто-режима: лимиты, паузы, надёжность моделей
const headroomOf = (pid) => {                       // доля оставшегося лимита у провайдера: из заголовков ответов или баланса; неизвестно — 1
  const p = settings.providers.find((x) => x.id === pid); if (!p) return 1; if (p.localManaged || p.presetId === 'orbit') return 1;
  let host = ''; try { host = new URL(p.baseUrl).host; } catch { /* встроенный */ }
  const q = quotaByHost[host], bal = balanceCache[pid], pcts = [];
  if (q && q.rate && Date.now() - q.ts < 15 * 60000) { const v = quota.pct(q.rate); if (v !== null && v !== undefined) pcts.push(v); }
  if (bal && bal.pct !== null && bal.pct !== undefined) pcts.push(bal.pct);
  return pcts.length ? Math.max(0, Math.min(1, Math.min(...pcts) / 100)) : 1;
};
const smartAuto = () => settings.auto?.smart !== false;
const recentHits = {};                              // providerId -> времена последних запросов
const recentUse = () => { const lim = Date.now() - 15 * 60000, out = {}; for (const [id, arr] of Object.entries(recentHits)) { const a = arr.filter((t) => t > lim); recentHits[id] = a; out[id] = a.length; } return out; };
// Авто-режим пользуется только проверенными моделями. Если у провайдера (например, NVIDIA) ничего не проверено, проверяем несколько подходящих сами.
const SKIP_MODEL = /embed|whisper|tts|rerank|guard|moderation|image|dall|diffusion|stable|vision-only|ocr|audio|speech|transcri|clip|safety|nv-embed|bge|parakeet/i;
const LIKELY = /instruct|chat|turbo|flash|mini|llama|qwen|mistral|deepseek|gemma|nemotron|gpt|command|phi|glm|kimi|grok/i;
async function autoVerify(p) {
  if (!settings.auto?.enabled || !p || p.connected === false || p.localManaged || p.presetId === 'orbit') return;
  if (byId(p.presetId)?.needsKey !== false && !p.apiKey) return;
  const models = p.models || []; if (!models.length || models.some((m) => m.check && m.check.ok)) return;
  const pick = models.filter((m) => !m.check && !SKIP_MODEL.test(m.id)).sort((a, b) => (LIKELY.test(b.id) - LIKELY.test(a.id)) || (power(a.id) - power(b.id))).slice(0, 6);
  for (const m of pick) { try { await runCheck(p, m.id); } catch { /* пропускаем */ } }
  persist();
}
const verifyAll = () => { (async () => { for (const p of settings.providers) await autoVerify(p); })().catch(() => {}); };
async function runCheck(p, modelId, signal) {
  if (p.localManaged) return;
  const r = await checkModel(p, modelId, signal);
  const m = p.models.find((x) => x.id === modelId);
  const check = { ok: r.ok, tools: r.tools, ms: r.ms, error: r.error, at: Date.now() };
  if (m) m.check = check;
  send('check:update', { providerId: p.id, model: modelId, check });
  return check;
}

ipcMain.handle('provider:check', async (_e, { id, model }) => {
  const p = findProvider(id); if (!p) return null;
  await runCheck(p, model); persist(); return publicProvider(p);
});

ipcMain.handle('provider:checkAll', async (_e, { id, models }) => {
  const p = findProvider(id); if (!p) return null;
  checkAc?.abort(); checkAc = new AbortController();
  const signal = checkAc.signal;
  const queue = (models && models.length ? models : p.models.map((m) => m.id)).slice();
  const worker = async () => {
    while (queue.length && !signal.aborted) {
      const m = queue.shift();
      try { await runCheck(p, m, signal); } catch { /* отмена */ }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  persist();
  return publicProvider(p);
});
ipcMain.handle('provider:cancelChecks', () => { checkAc?.abort(); });

// Автоопределение локальных серверов (Ollama, LM Studio, OmniRoute…): отвечает ли адрес и нужен ли ключ.
ipcMain.handle('preset:probe', async (_e, baseUrl) => {
  const url = String(baseUrl || '').replace(/\/+$/, '');
  if (!/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(url)) return { running: false, error: 'проверяются только локальные адреса' };
  try {
    const res = await fetch(url + '/models', { signal: AbortSignal.timeout(2000) });
    return { running: true, needsKey: res.status === 401 || res.status === 403, status: res.status };
  } catch (e) { return { running: false, error: (e.cause && e.cause.code) || e.message }; }
});

// ---------- IPC: вход и буфер обмена ----------

ipcMain.handle('auth:openrouter', async (_e, arg) => {
  const o = arg && typeof arg === 'object' ? arg : { id: arg };
  loginAc?.abort(); loginAc = new AbortController();
  try {
    const { key } = await loginOpenRouter({ openExternal, signal: loginAc.signal });
    const p = upsertProvider({ id: o.id || undefined, name: o.name || undefined, presetId: 'openrouter', apiKey: key });
    persist();
    if (win) { win.show(); win.focus(); }
    await refreshModels(p);
    return { ok: true, provider: publicProvider(p) };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('auth:cancel', () => { loginAc?.abort(); });

ipcMain.handle('auth:watch', (_e, presetId) => {
  clearInterval(clipTimer);
  const preset = byId(presetId);
  const rx = preset?.keyPattern ? new RegExp(preset.keyPattern) : /^[A-Za-z0-9_.\-]{30,200}$/;
  const before = clipboard.readText();
  clipTimer = setInterval(() => {
    const t = clipboard.readText().trim();
    if (t && t !== before && rx.test(t)) { clearInterval(clipTimer); clipTimer = null; send('clipboard:key', { presetId, key: t }); }
  }, 700);
  setTimeout(() => { if (clipTimer) { clearInterval(clipTimer); clipTimer = null; } }, 5 * 60 * 1000).unref?.();
});
ipcMain.handle('auth:unwatch', () => { clearInterval(clipTimer); clipTimer = null; });

// ---------- IPC: настройки ----------

const clamp = (n, lo, hi, d) => (Number.isFinite(+n) ? Math.min(hi, Math.max(lo, Math.round(+n))) : d);
function applySettingsPatch(patch) {
  for (const k of ['workspace', 'access', 'toolToggles', 'customInstructions', 'failover', 'fastFinish', 'planMode']) if (patch[k] !== undefined) settings[k] = patch[k];
  for (const k of ['autoApproveFiles', 'notify', 'stream', 'smartTools', 'memoryEnabled', 'skillsEnabled', 'skillsAuto', 'redactSecrets', 'allowAdmin', 'fullAutonomy']) if (patch[k] !== undefined) settings[k] = !!patch[k];
  if (['workspace', 'anywhere'].includes(patch.fsScope)) settings.fsScope = patch.fsScope;
  if (['auto', 'off', 'low', 'medium', 'high'].includes(patch.reasoning)) settings.reasoning = patch.reasoning;
  if (['auto', 'ru', 'en'].includes(patch.language)) settings.language = patch.language;
  if (['violet', 'blue', 'green', 'orange', 'pink'].includes(patch.accent)) settings.accent = patch.accent;
  if (patch.temperature !== undefined) settings.temperature = (patch.temperature === null || patch.temperature === '' || !Number.isFinite(+patch.temperature)) ? null : Math.min(2, Math.max(0, +patch.temperature));
  if (patch.maxTokens !== undefined) settings.maxTokens = clamp(patch.maxTokens, 256, 64000, 8192);
  if (patch.commandTimeoutSec !== undefined) settings.commandTimeoutSec = clamp(patch.commandTimeoutSec, 5, 600, 120);
  if (patch.live) {
    const l = patch.live; const cur = settings.live;
    if (typeof l.voice === 'string') cur.voice = l.voice;
    if (l.rate !== undefined) cur.rate = Math.min(2, Math.max(0.5, +l.rate || 1));
    if (l.pauseMs !== undefined) cur.pauseMs = clamp(l.pauseMs, 500, 3000, 1100);
    if (l.speak !== undefined) cur.speak = !!l.speak;
    if (l.subtitles !== undefined) cur.subtitles = !!l.subtitles;
    if (['auto', 'ru', 'en', 'hy'].includes(l.lang)) cur.lang = l.lang;
    if (['f', 'm'].includes(l.voiceGender)) cur.voiceGender = l.voiceGender;
    if (l.bargeIn !== undefined) cur.bargeIn = !!l.bargeIn;
    if (l.sounds !== undefined) cur.sounds = !!l.sounds;
    if (l.orbSize !== undefined) { cur.orbSize = clamp(l.orbSize, 80, 240, 124); if (liveWin && !liveWin.isDestroyed()) { const b = liveWin.getBounds(), w = cur.orbSize + 20, hh = cur.orbSize + 12; liveWin.setBounds({ x: Math.round(b.x + (b.width - w) / 2), y: b.y + b.height - hh, width: w, height: hh }); } }
    if (l.orbColor === '' || /^#[0-9a-f]{6}$/i.test(l.orbColor)) cur.orbColor = l.orbColor;
    if (l.orbSpeed !== undefined) cur.orbSpeed = Math.min(3, Math.max(0.3, +l.orbSpeed || 1));
    if (['particles', 'rings', 'none'].includes(l.orbFx)) cur.orbFx = l.orbFx;
    if (l.autoSpeak !== undefined) cur.autoSpeak = !!l.autoSpeak;
    if (l.vision !== undefined) cur.vision = !!l.vision;
    if (['edge', 'eleven', 'windows'].includes(l.tts)) cur.tts = l.tts;
    if (typeof l.elevenKey === 'string' && l.elevenKey !== '•••') cur.elevenKey = l.elevenKey.trim();
    if (typeof l.elevenVoice === 'string') cur.elevenVoice = l.elevenVoice.trim();
    if (l.hotkey !== undefined) { cur.hotkey = !!l.hotkey; registerHotkey(); }
    pushLive();
  }
  if (patch.avatar) {
    const a = patch.avatar, cur = settings.avatar || (settings.avatar = {});
    const clampF = (v, fb) => (Number.isFinite(+v) ? Math.min(1, Math.max(0, Math.round(+v * 100) / 100)) : fb);
    if (a.enabled !== undefined) cur.enabled = !!a.enabled;
    if (['keeper', 'visitor', 'sprout', 'sentinel', 'lantern', 'flame', 'warden'].includes(a.figure)) cur.figure = a.figure;
    if (['', 'small', 'capsule', 'big', 'block', 'pebble', 'drop', 'dome', 'loaf'].includes(a.head)) cur.head = a.head;
    if (['', 'mountain', 'column', 'square', 'longneck', 'slight', 'shrug', 'taper'].includes(a.body)) cur.body = a.body;
    if (['calm', 'warm', 'curious', 'unsure', 'delighted', 'startled', 'angry', 'deflated', 'docile', 'disdainful', 'neutral'].includes(a.restingMood)) cur.restingMood = a.restingMood;
    if (a.expressiveness !== undefined) cur.expressiveness = clampF(a.expressiveness, 0.9);
    if (a.spikiness !== undefined) cur.spikiness = clampF(a.spikiness, 0.3);
    if (a.followPointer !== undefined) cur.followPointer = !!a.followPointer;
    if (a.ballWhileWorking !== undefined) cur.ballWhileWorking = !!a.ballWhileWorking;
    if (a.showInWelcome !== undefined) cur.showInWelcome = !!a.showInWelcome;
    if (a.showInHeader !== undefined) cur.showInHeader = !!a.showInHeader;
    if (a.showInMessages !== undefined) cur.showInMessages = !!a.showInMessages;
    if (['visi', 'orb'].includes(a.liveMode)) cur.liveMode = a.liveMode;
    if (['face', 'bust'].includes(a.liveFraming)) cur.liveFraming = a.liveFraming;
    if (['glow', 'clean', 'minimal'].includes(a.liveCircleStyle)) cur.liveCircleStyle = a.liveCircleStyle;
    pushLive();
  }
  if (patch.look) {
    const k = patch.look, cur = settings.look || {};
    settings.look = { icon: Number.isInteger(k.icon) && k.icon >= 0 && k.icon <= 16 ? k.icon : cur.icon || 0, glass: k.glass !== undefined ? clamp(k.glass, 0, 100, 0) : cur.glass || 0,
      bg: ['plain', 'gradient', 'aurora'].includes(k.bg) ? k.bg : cur.bg || 'plain', radius: [8, 14, 16, 20, 22].includes(k.radius) ? k.radius : cur.radius || 16, v: 3, name: String(k.name ?? cur.name ?? '').slice(0, 24), color: k.color === '' || /^#[0-9a-f]{6}$/i.test(k.color) ? k.color : cur.color || '', font: ['', 'serif', 'mono', 'system'].includes(k.font) ? k.font : cur.font || '', side: ['left', 'right'].includes(k.side) ? k.side : cur.side || 'left', glow: k.glow !== undefined ? !!k.glow : cur.glow !== false, agentCursor: k.agentCursor !== undefined ? !!k.agentCursor : cur.agentCursor !== false };
    applyAppIcon();
  }
  if (patch.telegram) {
    const k = patch.telegram, cur = settings.telegram || (settings.telegram = { chats: [], chatMap: {} });
    if (k.enabled !== undefined) cur.enabled = !!k.enabled;
    if (typeof k.token === 'string' && k.token !== '•••') cur.token = k.token.trim();
    if (k.autoReply !== undefined) cur.autoReply = !!k.autoReply;
    if (Array.isArray(k.chats)) cur.chats = k.chats.filter((c) => c && c.id !== undefined && String(c.id).trim()).slice(0, 20).map((c) => ({ id: String(c.id).trim(), title: String(c.title || c.id).slice(0, 80), type: String(c.type || ''), username: c.username ? String(c.username).replace(/^@/, '') : undefined }));
    tgRestart();
  }
  if (patch.maxAgents !== undefined) settings.maxAgents = clamp(patch.maxAgents, 1, 6, 3);
  if (patch.auto && patch.auto.enabled) setTimeout(verifyAll, 500);
  if (patch.perf) settings.perf = { ...settings.perf, disableGpu: !!patch.perf.disableGpu };
  if (patch.auto) settings.auto = { ...settings.auto, ...patch.auto };
  if (patch.voice) settings.voice = { ...settings.voice, ...patch.voice };
  if (patch.maxSteps !== undefined) settings.maxSteps = clamp(patch.maxSteps, 5, 100, 40);
  if (patch.retryRounds !== undefined) settings.retryRounds = clamp(patch.retryRounds, 0, 5, 2);
  if (patch.stepTimeoutSec !== undefined) settings.stepTimeoutSec = clamp(patch.stepTimeoutSec, 20, 600, 90);
  if (['enter', 'ctrl-enter'].includes(patch.sendKey)) settings.sendKey = patch.sendKey;
  if (['sm', 'md', 'lg'].includes(patch.fontSize)) settings.fontSize = patch.fontSize;
  persist(); return { settings: publicSettings(), workspace: workspaceRoot(settings) };
}
ipcMain.handle('settings:set', (_e, patch) => applySettingsPatch(patch || {}));
ipcMain.handle('workspace:pick', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Рабочая папка агента', properties: ['openDirectory', 'createDirectory'], defaultPath: workspaceRoot(settings) });
  if (r.canceled || !r.filePaths[0]) return null;
  settings.workspace = r.filePaths[0]; persist();
  return workspaceRoot(settings);
});
ipcMain.handle('tools:list', () => tools.list.map((t) => ({ name: t.name, category: t.category, danger: t.danger, description: t.description })));
ipcMain.handle('session:reset', () => { sessionAllowed.clear(); });
ipcMain.handle('shell:open', (_e, url) => openExternal(url));
ipcMain.handle('data:openFolder', () => shell.openPath(app.getPath('userData')));
ipcMain.handle('data:clearChats', () => {
  for (const c of store.listChats()) {                 // агенты — отдельный раздел: очистка чатов их не трогает
    if (c.agent) continue;
    const r = runs.get(c.id); if (r) r.ac.abort();
    chats.delete(c.id); store.deleteChat(c.id);
  }
  return store.listChats();
});

// ---------- IPC: голосовой ввод ----------

function voiceProvider() {
  const v = settings.voice || {};
  return (v.providerId && findProvider(v.providerId)) ||
    settings.providers.find((x) => x.presetId === 'groq' && x.apiKey) || settings.providers.find((x) => x.presetId === 'openai' && x.apiKey) || null;
}
ipcMain.handle('voice:info', () => {
  const p = voiceProvider();
  if (!p || (byId(p.presetId)?.needsKey !== false && !p.apiKey)) return { ok: false, reason: 'Для голосового ввода подключите Groq (бесплатно) или OpenAI и выберите провайдера в настройках → Общие.' };
  return { ok: true, provider: p.name };
});
ipcMain.handle('tts:speak', async (_e, { text }) => {
  const r = await tts.speak(String(text || '').slice(0, 1500), settings.live);
  return r ? { ok: true, mime: r.mime, data: r.data, via: r.via, error: r.via === 'edge' || r.via === 'eleven' ? '' : tts.lastError() } : { ok: false, error: tts.lastError() };
});
ipcMain.handle('voice:transcribe', async (_e, { data, mime, auto }) => {
  const p = voiceProvider();
  if (!p) return { ok: false, error: 'Нет провайдера для распознавания речи (нужен Groq или OpenAI).' };
  const r = await transcribe(p, { bytes: Buffer.from(data), mime, model: settings.voice?.model || undefined, language: auto ? (['ru', 'en', 'hy'].includes(settings.live?.lang) ? settings.live.lang : undefined) : (settings.voice?.language || undefined) });
  return r.error ? { ok: false, error: r.error } : { ok: true, text: require('./core/voice_clean').cleanTranscript(r.text) };
});

// ---------- IPC: закреплённое и вложения ----------

const IMG_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
function readImage(file) {
  const mime = IMG_MIME[path.extname(file).toLowerCase()];
  if (!mime) return null;
  const st = fs.statSync(file);
  if (st.size > 5_000_000) throw new Error(`${path.basename(file)}: изображение больше 5 МБ`);
  return { mime, b64: fs.readFileSync(file).toString('base64'), name: path.basename(file) };
}

async function addPaths(chat, paths, out) {
  for (const f of paths) {
    try {
      if (chat.pins.length >= 12) throw new Error('можно закрепить не больше 12 элементов');
      const st = fs.statSync(f);
      if (st.isDirectory()) chat.pins.push(await pinsLib.makeFolderPin(f));
      else { const img = readImage(f); if (img) out.images.push(img); else chat.pins.push(await pinsLib.makeFilePin(f)); }
    } catch (e) { out.errors.push(`${path.basename(f)}: ${e.message}`); }
  }
}

ipcMain.handle('pin:add', async (_e, { chatId, kind, value }) => {
  const chat = ensureChat(chatId);
  const out = { ok: true, images: [], errors: [] };
  try {
    if (kind === 'file' || kind === 'image') {
      const r = await dialog.showOpenDialog(win, kind === 'image'
        ? { title: 'Изображение', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Изображения', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }] }
        : { title: 'Закрепить файлы', properties: ['openFile', 'multiSelections'], defaultPath: workspaceRoot(settings) });
      if (r.canceled) return { ...out, pins: chat.pins };
      if (kind === 'image') { for (const f of r.filePaths) { try { const i = readImage(f); if (i) out.images.push(i); } catch (e) { out.errors.push(e.message); } } }
      else await addPaths(chat, r.filePaths, out);
    } else if (kind === 'folder') {
      const r = await dialog.showOpenDialog(win, { title: 'Закрепить папку', properties: ['openDirectory'], defaultPath: workspaceRoot(settings) });
      if (!r.canceled) await addPaths(chat, r.filePaths, out);
    } else if (kind === 'url') chat.pins.push(await pinsLib.makeUrlPin(value));
    else if (kind === 'note') chat.pins.push(pinsLib.makeNotePin(value));
  } catch (e) { out.errors.push(e.message); }
  if (chat.history.length) store.saveChat(chat);
  return { ...out, pins: chat.pins };
});
ipcMain.handle('pin:addPaths', async (_e, { chatId, paths }) => {
  const chat = ensureChat(chatId); const out = { ok: true, images: [], errors: [] };
  await addPaths(chat, (paths || []).filter(Boolean), out);
  if (chat.history.length) store.saveChat(chat);
  return { ...out, pins: chat.pins };
});
ipcMain.handle('pin:remove', (_e, { chatId, id }) => {
  const chat = ensureChat(chatId);
  chat.pins = chat.pins.filter((p) => p.id !== id);
  if (chat.history.length) store.saveChat(chat);
  return chat.pins;
});

// ---------- IPC: чаты и агент ----------

ipcMain.handle('chat:new', () => {
  const c = { id: crypto.randomBytes(8).toString('hex'), title: 'Новый чат', updated: Date.now(), history: [], pins: [] };
  chats.set(c.id, c); return c;
});
ipcMain.handle('chat:get', (_e, id) => getChat(id));
ipcMain.handle('chat:delete', (_e, id) => {
  runs.get(id)?.ac.abort();
  chats.delete(id); store.deleteChat(id); return store.listChats();
});

// Запуск агента в чате. Агентов может работать несколько одновременно (лимит settings.maxAgents).
function startRun({ chatId, text, images, live, roleSystem, parentSignal }) {
  if (runs.has(chatId)) return { ok: false, error: 'Этот агент уже работает. Дождитесь завершения или нажмите «Стоп».' };
  const maxA = Math.max(1, Math.min(8, settings.maxAgents || 3));
  if (runs.size >= maxA) return { ok: false, error: `Одновременно работает максимум агентов: ${maxA}. Дождитесь завершения или измените лимит в настройках.` };
  const chatForTools = ensureChat(chatId);
  const sTool = chatForTools.agent && chatForTools.agent.main ? spawnTool(chatForTools, () => runs.get(chatId) && runs.get(chatId).ac.signal) : null;
  const runTools = sTool ? { ...tools, list: [...tools.list, sTool], find: (n) => (n === sTool.name ? sTool : tools.find(n)) } : tools;
  if (chatForTools.agent && chatForTools.agent.main && !roleSystem) roleSystem = 'You are the MAIN agent. Split the user task into independent self-contained subtasks and call spawn_agents ONCE with all of them (each with a short role and a full task description), then combine the returned results into one final answer. Do small tasks yourself.';
  const imgs = (Array.isArray(images) ? images : []).filter((i) => i && i.b64 && /^image\//.test(i.mime)).slice(0, 4).map((i) => ({ mime: i.mime, b64: i.b64 }));
  const chat = ensureChat(chatId);
  const { list: candidates, note } = buildCandidates(text, imgs, chat.agent && chat.agent.providerId ? { providerId: chat.agent.providerId, model: chat.agent.model } : null);
  if (!candidates.length) return { ok: false, error: 'Выберите провайдера и модель в настройках.' };
  chat.history.push(imgs.length ? { role: 'user', text, images: imgs } : { role: 'user', text });
  if (!chat.agent && chat.history.filter((m) => m.role === 'user').length === 1) chat.title = (text || 'Изображение').replace(/\s+/g, ' ').slice(0, 42);
  chat.updated = Date.now();

  const ac = new AbortController();
  const run = { chatId, ac, pending: new Map() }; runs.set(chatId, run);
  if (parentSignal) { if (parentSignal.aborted) ac.abort(); else parentSignal.addEventListener('abort', () => ac.abort(), { once: true }); }
  let finish; const done = new Promise((r) => { finish = r; }); let lastError = '';
  const emit = (ev) => {
    if (ev.type === 'error') { log.error('agent', ev.text); lastError = ev.text; }
    else if (ev.type === 'tool' && ev.state === 'error') log.warn('tool', `${ev.name}: ${String(ev.output || '').slice(0, 200)}`);
    if (ev.type === 'usage') {                       // счётчик токенов: по чату и за сегодня
      (recentHits[ev.providerId] ||= []).push(Date.now());
      const d = new Date().toISOString().slice(0, 10), u = settings.usage && settings.usage.date === d ? settings.usage : (settings.usage = { date: d, in: 0, out: 0 });
      const led = ((settings.ledger ||= {})[d] ||= {}), key = `${ev.providerId || '?'}|${ev.model || '?'}`, le = (led[key] ||= { name: ev.providerName || '?', req: 0, in: 0, out: 0 });
      le.req++; le.in += ev.input; le.out += ev.output; le.name = ev.providerName || le.name;
      const lc = ((settings.ledgerChat ||= {})[d] ||= {}), ce = (lc[chat.id] ||= { title: chat.title || 'Без названия', in: 0, out: 0 }); ce.in += ev.input; ce.out += ev.output; ce.title = chat.title || ce.title;
      for (const bag of [settings.ledger, settings.ledgerChat]) for (const day of Object.keys(bag)) if (day < new Date(Date.now() - 14 * 864e5).toISOString().slice(0, 10)) delete bag[day];
      u.in += ev.input; u.out += ev.output; chat.tokens = { in: ((chat.tokens || {}).in || 0) + ev.input, out: ((chat.tokens || {}).out || 0) + ev.output };
      ev = { ...ev, chatTotal: chat.tokens, day: { in: u.in, out: u.out } }; persist();
    }
    send('agent:event', { chatId, ...(live ? { live: true } : {}), ...ev });
  };
  const ask = (q) => new Promise((resolve) => {
    run.pending.set(q.callId, resolve);
    emit({ type: 'approval', callId: q.callId, name: q.name, category: q.category, preview: q.preview, noSession: !!q.noSession });
    ac.signal.addEventListener('abort', () => resolve('deny'), { once: true });
    if (settings.notify !== false && win && !win.isFocused()) win.flashFrame(true);
  });

  const askUser = (q) => new Promise((resolve) => {
    run.pending.set(q.callId, resolve);
    if (live && win) { win.show(); win.focus(); }     // в Live-режиме вопрос показываем в основном окне
    send('question:ask', { chatId, callId: q.callId, question: q.question, options: q.options || [] });
    if (settings.notify !== false && win && !win.isFocused()) win.flashFrame(true);
    ac.signal.addEventListener('abort', () => { send('question:close', { callId: q.callId }); resolve(''); }, { once: true });
  });

  (async () => {
    try {
      if (note) emit({ type: 'status', text: note });
      // Команды «запомни …» / «забудь …» приложение выполняет само: работает с любой моделью, даже без инструментов.
      const mc = settings.memoryEnabled !== false && memoryLib.parseMemoryCommand(text);
      if (mc) {
        const reply = await memoryLib.applyCommand(memoryDir, mc);
        chat.history.push({ role: 'assistant', text: reply });
        emit({ type: 'assistant-start' }); emit({ type: 'assistant-delta', text: reply }); emit({ type: 'assistant-end', text: reply });
        return;
      }
      const parts = [roleSystem || '', chat.agent && chat.agent.role && !roleSystem ? `Your role: ${chat.agent.role}` : '', await pinsLib.renderPins(chat.pins),
        `Your name is ${settings.fullAutonomy ? 'Altron' : (settings.look && settings.look.name) || 'Jarvis'}.`,
        projectRules(),
        settings.planMode ? 'PLAN MODE: first reply only with a short numbered plan and stop. Do not call tools that change anything until the user approves the plan.' : '',
        `Current local date and time: ${new Date().toLocaleString('ru-RU', { dateStyle: 'full', timeStyle: 'short' })}.`,
        'You can operate any Windows application: ui_list / ui_click / ui_type, mouse and keyboard tools, and screenshots to verify the result. Do not refuse reasonable computer tasks. If something is blocked (an administrator window, a missing permission), say exactly what is blocked and how the user can allow it. For delayed or recurring work (at a time, every day, every N minutes) use schedule_task.'];
      if (settings.skillsEnabled !== false) parts.push(skillsLib.skillsPrompt(getSkills(), text, settings.skillsAuto !== false));
      if (settings.memoryEnabled !== false) parts.push(memoryLib.memoryPrompt(memoryDir));
      const extraSystem = parts.filter(Boolean).join('\n\n');
      const redact = settings.redactSecrets === false ? undefined : createRedactor(() => settings.providers.map((p) => p.apiKey).filter(Boolean));
      await runAgent({ candidates, tools: runTools, settings, history: chat.history, emit, ask, askUser, redact, signal: ac.signal, sessionAllowed, extraSystem, fastFinish: settings.fastFinish !== false && isSimpleCommand(text), voice: !!live, chatId, onResult: (x) => { health.record(x); if (!x.ok && smartAuto()) send('health:update', health.snapshot()); }, prepProvider: (p, em) => prepareProvider(p, em) });
    } catch (e) {
      if (e.name === 'AbortError') { if (!e.loop) emit({ type: 'status', text: 'Остановлено' }); }
      else { emit({ type: 'error', text: e.message }); log.error('agent', e.message); }
    } finally {
      chat.updated = Date.now(); store.saveChat(chat);
      runs.delete(chatId);
      emit({ type: 'done', title: chat.title, chats: store.listChats() });
      finish(([...chat.history].reverse().find((m) => m.role === 'assistant' && m.text) || {}).text || (lastError ? `Ошибка: ${lastError}` : ''));
    }
  })();
  return { ok: true, title: chat.title, done };
}

function stopRun(run) {                              // остановка, которая срабатывает всегда
  run.ac.abort();
  for (const [k, r] of [...run.pending]) { run.pending.delete(k); try { r('deny'); } catch { /* ок */ } }       // ждущие подтверждения и вопросы не держат задачу
  const t = setTimeout(() => {                         // если задача не закрылась за 4 секунды (зависший инструмент или сеть) — закрываем принудительно
    if (runs.get(run.chatId) === run) { runs.delete(run.chatId); const c = chats.get(run.chatId); try { if (c) store.saveChat(c); } catch { /* ок */ } send('agent:event', { chatId: run.chatId, type: 'done', title: c && c.title, chats: store.listChats() }); }
  }, 4000); if (t.unref) t.unref();
}
ipcMain.handle('agent:stop', (_e, a) => { const id = a && (a.chatId || (typeof a === 'string' ? a : '')); if (id) { const r = runs.get(id); if (r) stopRun(r); } else for (const r of [...runs.values()]) stopRun(r); });
ipcMain.handle('agent:answer', (_e, a, b) => {
  const { callId, answer } = typeof a === 'string' ? { callId: a, answer: b } : (a || {});
  for (const run of runs.values()) { const r = run.pending.get(callId); if (r) { run.pending.delete(callId); r(String(answer ?? '')); return; } }
});
ipcMain.handle('agent:approve', (_e, a, b) => {
  const { callId, decision } = typeof a === 'string' ? { callId: a, decision: b } : (a || {});
  for (const run of runs.values()) { const r = run.pending.get(callId); if (r) { run.pending.delete(callId); r(decision); return; } }
});
ipcMain.handle('agent:create', (_e, { name, role, group, providerId, model, main } = {}) => {
  const c = ensureChat(crypto.randomBytes(8).toString('hex'));
  c.agent = { name: String(name || 'Агент').trim().slice(0, 40), role: String(role || '').slice(0, 300), main: !!main, group: String(group || '').trim().slice(0, 40), parentId: '', providerId: providerId || '', model: model || '' };
  c.title = c.agent.name; c.updated = Date.now(); store.saveChat(c);
  return { id: c.id, chats: store.listChats() };
});
ipcMain.handle('agent:update', (_e, { id, name, role, group, providerId, model } = {}) => {
  const c = getChat(id); if (!c || !c.agent) return store.listChats();
  if (name) { c.agent.name = String(name).trim().slice(0, 40); c.title = c.agent.name; }
  if (role !== undefined) c.agent.role = String(role).slice(0, 300);
  if (group !== undefined) c.agent.group = String(group).trim().slice(0, 40);
  if (providerId !== undefined) { c.agent.providerId = providerId; c.agent.model = model || ''; }
  store.saveChat(c); return store.listChats();
});

// Как в Claude Code: правила проекта из AGENTS.md / CLAUDE.md и команды /имя из папки проекта
function projectRules() {
  for (const f of ['AGENTS.md', 'CLAUDE.md']) { try { return `Project rules (${f}):\n` + require('fs').readFileSync(path.join(settings.workspace, f), 'utf8').slice(0, 6000); } catch { /* нет файла */ } }
  return '';
}
function slashCommand(text) {
  const x = /^\/([\w-]+)\s*([\s\S]*)$/.exec(String(text || '')); if (!x) return text;
  const [, name, args] = x;
  if (name === 'plan') return `Составь только план, ничего не выполняй, дождись моего согласия.\n\n${args}`;
  if (name === 'run') return `Выполни в терминале и покажи вывод: ${args}`;
  if (name === 'git') return `Выполни git ${args || 'status'} в папке проекта и покажи результат.`;
  for (const dir of ['.claude/commands', '.opencode/command', 'commands']) { try { return require('fs').readFileSync(path.join(settings.workspace, dir, name + '.md'), 'utf8').split('$ARGUMENTS').join(args); } catch { /* дальше */ } }
  return text;
}
let liveShotNext = false;                            // «показать экран в следующей фразе» из меню Live
ipcMain.handle('agent:send', async (_e, { chatId, text, images, live }) => {
  let hint = '';
  if (live && (settings.live.vision || liveShotNext) && !(Array.isArray(images) && images.length)) {
    liveShotNext = false;
    try { overlay && overlay.act({ kind: 'look', chatId }); const s = await takeScreenshot(); images = [{ mime: s.mime, b64: s.b64 }]; hint = 'A fresh screenshot of the user\'s screen is attached to this message: use it when the user refers to what is on the screen.'; } catch { /* экран недоступен */ }
  }
  const r = startRun({ chatId, text: slashCommand(text), images, live, roleSystem: hint });
  return r.ok ? { ok: true, title: r.title } : r;
});

// Инструмент главного агента: раздать задачи помощникам и получить их результаты.
function spawnTool(parent, getSignal) {
  const provs = settings.providers.filter((p) => p.connected !== false && p.model).map((p) => `${p.name} (${p.model})`).slice(0, 12).join('; ');
  return {
    name: 'spawn_agents', category: 'general', danger: false, noSession: false,
    description: `Run several helper agents IN PARALLEL and get all their results. Each agent: name, role (one short sentence), task (full, self-contained instructions), optional provider (exact provider name${provs ? ': ' + provs : ''}). Use for independent subtasks. Max 8.`,
    schema: { type: 'object', properties: { agents: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, role: { type: 'string' }, task: { type: 'string' }, provider: { type: 'string' } }, required: ['task'] } } }, required: ['agents'] },
    summarize: (a) => `агентов: ${(a.agents || []).length}`,
    async run(a) {
      const items = (a.agents || []).filter((x) => x && x.task).slice(0, 8);
      if (!items.length) return 'No agents given.';
      const conc = Math.max(1, (settings.maxAgents || 3) - 1), out = new Array(items.length); let next = 0;
      const worker = async () => {
        for (let i = next++; i < items.length; i = next++) {
          const it = items[i], id = crypto.randomBytes(8).toString('hex'), c = ensureChat(id);
          const pv = it.provider && settings.providers.find((p) => String(p.name).toLowerCase() === String(it.provider).toLowerCase());
          c.agent = { name: String(it.name || `Агент ${i + 1}`).slice(0, 40), role: String(it.role || '').slice(0, 300), parentId: parent.id, sub: true, providerId: pv ? pv.id : '', model: pv ? pv.model : '' };
          c.title = c.agent.name; c.updated = Date.now(); store.saveChat(c); send('chats:update', store.listChats());
          let r; for (let tries = 0; tries < 60; tries++) { r = startRun({ chatId: id, text: String(it.task), roleSystem: c.agent.role ? `Your role: ${c.agent.role}. You are a helper agent: do exactly the task and report the result concisely.` : 'You are a helper agent: do exactly the task and report the result concisely.', parentSignal: getSignal() }); if (r.ok || !/максимум/.test(r.error)) break; await new Promise((res) => setTimeout(res, 1500)); }
          out[i] = `### ${c.agent.name}\n` + (r && r.ok ? String(await r.done).slice(0, 3500) || '(нет ответа)' : `(не запущен: ${r && r.error})`);
        }
      };
      await Promise.all(Array.from({ length: Math.min(conc, items.length) }, worker));
      return out.join('\n\n');
    }
  };
}


ipcMain.handle('chat:export', async (_e, id) => {
  const chat = getChat(id);
  if (!chat || !chat.history.length) return { ok: false, error: 'Чат пуст' };
  const r = await dialog.showSaveDialog(win, { defaultPath: (chat.title || 'chat').replace(/[\\/:*?"<>|]+/g, ' ').trim() + '.md', filters: [{ name: 'Markdown', extensions: ['md'] }] });
  if (r.canceled || !r.filePath) return { ok: false, canceled: true };
  fs.writeFileSync(r.filePath, chatToMarkdown(chat), 'utf8');
  return { ok: true, path: r.filePath };
});

ipcMain.handle('data:export', async (_e, { passphrase } = {}) => {
  try {
    const data = { settings, chats: store.listChats().map((c) => getChat(c.id)).filter(Boolean) };
    const text = backup.pack(data, passphrase || '');
    const r = await dialog.showSaveDialog(win, { defaultPath: 'orbit-backup' + (passphrase ? '-encrypted' : '') + '.json', filters: [{ name: 'Jarvis backup', extensions: ['json'] }] });
    if (r.canceled || !r.filePath) return { ok: false, canceled: true };
    fs.writeFileSync(r.filePath, text, 'utf8');
    return { ok: true, path: r.filePath, chats: data.chats.length };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('data:import', async (_e, { passphrase } = {}) => {
  try {
    if (runs.size) return { ok: false, error: 'Сначала остановите агентов' };
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Jarvis backup', extensions: ['json'] }] });
    if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
    const d = backup.unpack(fs.readFileSync(r.filePaths[0], 'utf8'), passphrase || '');
    store.saveSettings(d.settings); settings = store.loadSettings();
    for (const c of d.chats) store.saveChat(c);
    chats.clear(); persist();
    setTimeout(() => { if (win && !win.isDestroyed()) win.reload(); }, 300);
    return { ok: true, providers: settings.providers.length, chats: d.chats.length };
  } catch (e) { return { ok: false, error: e.message, needPass: !!e.needPass }; }
});

// ---------- Live-режим: маленькое окно с «шаром» для голосового разговора ----------

function openLive() {
  if (liveWin && !liveWin.isDestroyed()) { liveWin.show(); liveWin.focus(); return; }
  let pos = {};
  try { const wa = screen.getPrimaryDisplay().workArea; pos = { x: wa.x + wa.width - 164, y: wa.y + wa.height - 156 };
    const p = settings.live.pos;                         // запомненное место шарика (нижний центр)
    if (p && Number.isFinite(p.cx) && Number.isFinite(p.by)) { const w2 = screen.getDisplayNearestPoint({ x: p.cx, y: p.by }).workArea; if (p.cx > w2.x && p.cx < w2.x + w2.width && p.by > w2.y && p.by <= w2.y + w2.height) pos = { x: Math.round(p.cx - 72), y: Math.round(p.by - 136) }; } } catch { /* без позиции */ }
  liveWin = new BrowserWindow({
    width: 144, height: 136, ...pos, frame: false, transparent: !GPU_OFF, hasShadow: false, resizable: false, alwaysOnTop: true, skipTaskbar: true, show: false, backgroundColor: GPU_OFF ? '#0b0d14' : '#00000000', title: 'Jarvis Live',
    icon: path.join(__dirname, '..', 'build', 'icon.ico'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  liveWin.once('ready-to-show', () => liveWin.show());
  liveWin.on('closed', () => { liveWin = null; });
  liveWin.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file://')) e.preventDefault(); });
  liveWin.loadFile(path.join(__dirname, 'live', 'live.html'));
}
function closeLive() { if (liveWin && !liveWin.isDestroyed()) liveWin.close(); }
ipcMain.handle('live:open', () => { openLive(); return true; });
ipcMain.handle('live:close', () => { closeLive(); return true; });
ipcMain.handle('live:toggle', () => { liveWin && !liveWin.isDestroyed() ? closeLive() : openLive(); return true; });
ipcMain.handle('live:expand', () => { closeLive(); if (win) { win.show(); win.focus(); } return true; });
ipcMain.handle('live:size', (_e, { w, h }) => {          // шарик растёт вверх от своего места: нижний центр на месте
  if (!liveWin || liveWin.isDestroyed()) return false;
  const b = liveWin.getBounds(); w = clamp(w, 120, 420, 144); h = clamp(h, 120, 640, 136);
  const wa = screen.getDisplayMatching(b).workArea;
  const x = Math.min(Math.max(b.x + Math.round((b.width - w) / 2), wa.x), wa.x + wa.width - w);
  liveWin.setBounds({ x, y: Math.max(wa.y, b.y + b.height - h), width: w, height: h }); return true;
});
let posT = null;
ipcMain.handle('live:drag', (_e, { dx, dy }) => { if (liveWin && !liveWin.isDestroyed()) { const [x, y] = liveWin.getPosition(); liveWin.setPosition(x + Math.round(dx), y + Math.round(dy)); clearTimeout(posT); posT = setTimeout(() => { if (liveWin && !liveWin.isDestroyed()) { const b = liveWin.getBounds(); settings.live.pos = { cx: b.x + b.width / 2, by: b.y + b.height }; persist(); } }, 500); } return true; });
function setSubs(on) { settings.live.subtitles = !!on; persist(); if (liveWin && !liveWin.isDestroyed()) liveWin.webContents.send('live:subtitles', !!on); }
function applyAppIcon() {                         // значок окна и панели задач: один из 16 вариантов или стандартный
  try {
    const n = (settings.look && settings.look.icon) || 0, ni = electron.nativeImage; if (!ni || !win || win.isDestroyed()) return;
    const img = ni.createFromPath(n ? path.join(__dirname, 'renderer', 'icons', `icon-${n}.png`) : path.join(__dirname, 'renderer', 'icons', 'main.png'));
    if (!img.isEmpty()) { win.setIcon(img); if (settingsWin && !settingsWin.isDestroyed()) settingsWin.setIcon(img); }
  } catch { /* значок не критичен */ }
}
const quotaByHost = {};                              // остатки по хостам: заголовки лимитов, ошибки 429 (до перезапуска)
require('./core/providers').setHeaderSink((url, status, headers) => {
  let host; try { host = new URL(url).host; } catch { return; }
  const q = (quotaByHost[host] ||= { limited: 0, lastLimited: 0, rate: null, ts: 0 });
  if (status === 429) { q.limited++; q.lastLimited = Date.now(); }
  const r = quota.parseRate(headers); if (r) { q.rate = r; q.ts = Date.now(); }
});
const balanceCache = {};
// ---------- локальная модель (llama.cpp): установка, запуск по требованию ----------
let localInst = null, cpuCache = null;
const local = () => (localInst ||= new Local({ dir: path.join(app.getPath('userData'), 'local'), getCfg: () => settings.local || {}, killTree: require('./core/mcp').killTree }));
function ensureLocalProvider() {                    // встроенная локальная модель видна в списке провайдеров, пока она включена и выбрана
  const cfg = settings.local || (settings.local = { enabled: false, model: '', port: 8099 }), idx = settings.providers.findIndex((p) => p.localManaged);
  if (!cfg.enabled || !cfg.model) { if (idx >= 0) settings.providers.splice(idx, 1); return; }
  const id = cfg.model.replace(/\.gguf$/i, ''), base = {
    id: idx >= 0 ? settings.providers[idx].id : 'local-' + crypto.randomBytes(3).toString('hex'), presetId: 'llamacpp', name: 'Локальная модель', baseUrl: `http://127.0.0.1:${cfg.port || 8099}/v1`, kind: 'openai', apiKey: '',
    model: id, models: [{ id, name: id, check: { ok: true, tools: false, ms: 3000 } }], connected: true, localManaged: true, noTools: true, localParams: (require('./core/localmodel').CATALOG.find((c) => c.file === cfg.model) || {}).params || 1 };
  if (idx >= 0) settings.providers[idx] = { ...settings.providers[idx], ...base }; else settings.providers.push(base);
}
const progress = (p) => send('local:progress', p);
async function prepareProvider(p, em) { if (p && p.localManaged) { await local().ensureRunning(em); local().touch(); } }
let pcCache = null;
ipcMain.handle('local:state', async () => {
  const L = local(), pcl = require('./core/pcinfo'); cpuCache ||= require('./core/localmodel').cpuFeatures();
  if (!pcCache || Date.now() - pcCache.at > 20000) pcCache = { at: Date.now(), v: await pcl.getPcInfo(L.modelsDir, cpuCache) };
  const st = L.state(), pc = pcCache.v, rec = pcl.recommend(st.catalog, pc);
  return { ...st, cfg: settings.local, cpu: cpuCache, pc, recommended: rec, catalog: st.catalog.map((c) => ({ ...c, fit: pcl.assessModel(c, pc) })) };
});
ipcMain.handle('local:downloadUrl', async (_e, url) => {
  try { const file = await local().downloadUrl(url, progress); if (!settings.local.model) { settings.local.model = file; ensureLocalProvider(); persist(); } progress({ stage: 'done', text: 'Модель скачана' }); return { ok: true }; }
  catch (e) { progress({ stage: 'error', text: e.name === 'AbortError' ? 'Отменено' : e.message }); return { ok: false, error: e.message }; }
});
ipcMain.handle('local:enableMini', async () => {
  try {
    const L = local(); if (!L.exe()) await L.installEngine(progress);
    if (!L.models().length) await L.downloadModel('qwen25-05b', progress);
    const cfg = settings.local; if (!cfg.model || !L.models().some((m) => m.file === cfg.model)) cfg.model = L.models()[0].file;
    cfg.enabled = true; ensureLocalProvider(); persist(); progress({ stage: 'done', text: 'Готово: локальная модель включена' }); return { ok: true };
  } catch (e) { progress({ stage: 'error', text: e.name === 'AbortError' ? 'Отменено' : e.message }); return { ok: false, error: e.name === 'AbortError' ? 'Отменено' : e.message }; }
});
ipcMain.handle('local:installEngine', async () => { try { await local().installEngine(progress); progress({ stage: 'done', text: 'Движок установлен' }); return { ok: true }; } catch (e) { progress({ stage: 'error', text: e.message }); return { ok: false, error: e.message }; } });
ipcMain.handle('local:download', async (_e, id) => {
  try { const file = await local().downloadModel(id, progress); if (!settings.local.model) { settings.local.model = file; ensureLocalProvider(); persist(); } progress({ stage: 'done', text: 'Модель скачана' }); return { ok: true }; }
  catch (e) { progress({ stage: 'error', text: e.name === 'AbortError' ? 'Отменено' : e.message }); return { ok: false, error: e.message }; }
});
ipcMain.handle('local:addFile', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Файл модели (.gguf)', properties: ['openFile'], filters: [{ name: 'GGUF', extensions: ['gguf'] }] });
  if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
  try { progress({ stage: 'model', text: 'Копирую модель…' }); const file = await local().addFile(r.filePaths[0]); settings.local.model = file; ensureLocalProvider(); persist(); progress({ stage: 'done', text: 'Модель добавлена и выбрана' }); return { ok: true, file }; }
  catch (e) { progress({ stage: 'error', text: e.message }); return { ok: false, error: e.message }; }
});
ipcMain.handle('local:select', async (_e, file) => { await local().stop(); settings.local.model = file; ensureLocalProvider(); persist(); return { ok: true }; });
ipcMain.handle('local:setEnabled', async (_e, on) => { settings.local.enabled = !!on; if (!on) await local().stop(); ensureLocalProvider(); persist(); return { ok: true }; });
ipcMain.handle('local:remove', async (_e, file) => { await local().removeModel(file); if (settings.local.model === file) { settings.local.model = ''; ensureLocalProvider(); } persist(); return { ok: true }; });
ipcMain.handle('local:cancel', () => { local().cancel(); return true; });
ipcMain.handle('local:test', async () => { try { return { ok: true, ...(await local().test((ev) => progress({ stage: 'test', text: ev.text }))) }; } catch (e) { return { ok: false, error: e.message }; } });
function buildMonitor() {
  const days = [], today = new Date(); const sumDay = (d) => { let i = 0, o = 0, r = 0; for (const e of Object.values((settings.ledger || {})[d] || {})) { i += e.in; o += e.out; r += e.req; } return { in: i, out: o, req: r }; };
  for (let k = 6; k >= 0; k--) { const d = new Date(today.getTime() - k * 864e5).toISOString().slice(0, 10); days.push({ date: d, ...sumDay(d) }); }
  const provs = {}, t0 = days[6].date, wk = new Set(days.map((x) => x.date));
  for (const [d, led] of Object.entries(settings.ledger || {})) {
    if (!wk.has(d)) continue;
    for (const [key, e] of Object.entries(led)) {
      const [pid, model] = key.split('|'), p = (provs[pid] ||= { id: pid, name: e.name, req: 0, in: 0, out: 0, wReq: 0, wTok: 0, models: {} });
      p.wReq += e.req; p.wTok += e.in + e.out; if (d === t0) { p.req += e.req; p.in += e.in; p.out += e.out; }
      const m = (p.models[model] ||= { model, req: 0, tok: 0 }); m.req += e.req; m.tok += e.in + e.out;
    }
  }
  for (const sp of settings.providers) if (!provs[sp.id]) provs[sp.id] = { id: sp.id, name: sp.name, req: 0, in: 0, out: 0, wReq: 0, wTok: 0, models: {} };
  const list = Object.values(provs).map((p) => {
    const sp = settings.providers.find((x) => x.id === p.id); let host = ''; try { host = new URL(sp.baseUrl).host; } catch { /* встроенный */ }
    const q = quotaByHost[host], bal = balanceCache[p.id];
    return { ...p, builtin: !!(sp && sp.builtin), models: Object.values(p.models).sort((a, b) => b.tok - a.tok).slice(0, 5),
      limited: q ? q.limited : 0, rate: q && q.rate ? quota.rateText(q.rate) : '', ratePct: q && q.rate ? quota.pct(q.rate) : null, balance: bal ? bal.text : '', balancePct: bal ? bal.pct : null };
  }).sort((a, b) => b.wTok - a.wTok);
  const chatsAgg = {}; for (const [d, lc] of Object.entries(settings.ledgerChat || {})) if (wk.has(d)) for (const [id, e] of Object.entries(lc)) { const c = (chatsAgg[id] ||= { title: e.title, tok: 0 }); c.tok += e.in + e.out; c.title = e.title; }
  const fp = settings.providers.find((p) => p.builtin), fm = (fp && fp.models) || [];
  const hosts = Object.entries(quotaByHost).map(([host, q]) => ({ host, limited: q.limited })).filter((x) => x.limited);
  return { cooling: health.snapshot(), days, providers: list, chats: Object.values(chatsAgg).sort((a, b) => b.tok - a.tok).slice(0, 8),
    totals: { todayTok: days[6].in + days[6].out, todayReq: days[6].req, weekTok: days.reduce((n, x) => n + x.in + x.out, 0), weekReq: days.reduce((n, x) => n + x.req, 0) },
    free: { models: fm.length, checked: fm.filter((m) => m.check).length, working: fm.filter((m) => m.check && m.check.ok).length, tools: fm.filter((m) => m.check && m.check.ok && m.check.tools).length, limitedHosts: hosts } };
}
ipcMain.handle('health:reset', () => { health.reset(); return buildMonitor(); });
ipcMain.handle('monitor:get', () => buildMonitor());
ipcMain.handle('monitor:refresh', async () => {
  await Promise.all(settings.providers.filter((p) => p.apiKey && !p.builtin).map(async (p) => { try { const b = await quota.fetchBalance(p); if (b) balanceCache[p.id] = b; } catch { /* остаток не критичен */ } }));
  return buildMonitor();
});
// ---------- расписание: отложенные и повторяющиеся задания ----------
const schedList = () => (settings.schedules ||= []);
const pubSched = () => schedList().map((s) => ({ ...s, desc: schedLib.describe(s) }));
function notify(title, body) { try { const N = electron.Notification; if (N && N.isSupported()) new N({ title, body: String(body || '').slice(0, 200) }).show(); } catch { /* уведомление не критично */ } }
function fireSchedule(s) {
  let c = s.chatId ? getChat(s.chatId) : null;
  if (!c && s.agentId) c = getChat(s.agentId);
  if (!c) {
    c = ensureChat(crypto.randomBytes(8).toString('hex'));
    c.agent = { name: s.title, role: s.role || '', main: false, parentId: '', providerId: s.providerId || '', model: s.model || '' };
    c.title = s.title; c.updated = Date.now(); store.saveChat(c); send('chats:update', store.listChats());
  }
  s.chatId = c.id;
  const r = startRun({ chatId: c.id, text: `${s.task}\n\n(Запуск по расписанию: ${new Date().toLocaleString('ru-RU')})` });
  if (!r.ok) return r;
  s.lastRun = Date.now(); s.runs = (s.runs || 0) + 1; s.status = 'выполняется'; notify('Jarvis: запущено задание', s.title);
  r.done.then((text) => { s.status = 'готово'; s.lastResult = String(text || '').slice(0, 400); persist(); send('sched:update', pubSched()); notify('Jarvis: готово — ' + s.title, text); });
  return { ok: true };
}
function schedTick() {
  const now = Date.now(); let changed = false;
  for (const s of schedList()) {
    if (!schedLib.isDue(s, now)) continue;
    const r = fireSchedule(s); changed = true;
    if (r.ok) { s.tries = 0; if (s.when.type === 'once') { s.enabled = false; s.next = null; } else s.next = schedLib.nextRun(s, now); }
    else if ((s.tries = (s.tries || 0) + 1) > 20) { s.status = 'пропущено: ' + r.error; s.tries = 0; if (s.when.type === 'once') { s.enabled = false; s.next = null; } else s.next = schedLib.nextRun(s, now); }
    else s.next = now + 30000;                          // агент занят или достигнут лимит — повторим через 30 секунд
  }
  if (changed) { persist(); send('sched:update', pubSched()); }
}
function schedStartup() {                                // задания, время которых прошло, пока приложение было закрыто
  const now = Date.now();
  for (const s of schedList()) {
    if (!s.enabled || !s.next || s.next > now - 60000) continue;
    if (s.when.type === 'once' && now - s.next < 12 * 3600e3) { s.next = now + 5000; s.status = 'запуск после старта'; }
    else if (s.when.type === 'once') { s.enabled = false; s.next = null; s.status = 'пропущено: приложение было закрыто'; }
    else s.next = schedLib.nextRun(s, now);
  }
  persist();
}
function saveSchedule(a) {
  const task = String(a.task || '').trim(); if (!task) return { error: 'Опишите задание' };
  const w = a.when || {}, when = w.type === 'once' ? { type: 'once', at: +w.at } : w.type === 'interval' ? { type: 'interval', minutes: Math.max(1, Math.min(10080, +w.minutes || 60)) }
    : w.type === 'daily' ? { type: 'daily', time: String(w.time || ''), days: (Array.isArray(w.days) ? w.days : []).filter((d) => d >= 0 && d <= 6) } : null;
  if (!when || (when.type === 'once' && !(when.at > Date.now() - 60000)) || (when.type === 'daily' && !/^\d{1,2}:\d{2}$/.test(when.time))) return { error: 'Неверное время запуска' };
  let s = a.id && schedList().find((x) => x.id === a.id);
  if (!s) { s = { id: crypto.randomBytes(5).toString('hex'), runs: 0, created: Date.now() }; schedList().push(s); }
  Object.assign(s, { title: String(a.title || task).slice(0, 60), task, when, agentId: a.agentId || '', providerId: a.providerId || '', model: a.model || '', role: String(a.role || '').slice(0, 300), enabled: a.enabled !== false, status: '' });
  s.next = s.enabled ? schedLib.nextRun({ ...s, lastRun: when.type === 'interval' ? Date.now() : 0 }, Date.now()) : null;
  persist(); send('sched:update', pubSched()); return { ok: true, id: s.id, next: s.next };
}
ipcMain.handle('sched:list', () => pubSched());
ipcMain.handle('sched:save', (_e, a) => { const r = saveSchedule(a || {}); return { ...r, list: pubSched() }; });
ipcMain.handle('sched:delete', (_e, id) => { settings.schedules = schedList().filter((s) => s.id !== id); persist(); return pubSched(); });
ipcMain.handle('sched:toggle', (_e, { id, enabled }) => { const s = schedList().find((x) => x.id === id); if (s) { s.enabled = !!enabled; s.next = s.enabled ? schedLib.nextRun({ ...s, lastRun: Date.now() }, Date.now()) : null; persist(); } return pubSched(); });
ipcMain.handle('sched:run', (_e, id) => { const s = schedList().find((x) => x.id === id); if (!s) return { ok: false, error: 'Не найдено', list: pubSched() }; const r = fireSchedule(s); persist(); return { ...r, list: pubSched() }; });
const fmtWhen = (t) => new Date(t).toLocaleString('ru-RU', { dateStyle: 'full', timeStyle: 'short' });
tools.add({
  name: 'schedule_task', category: 'general', danger: false,
  description: 'Schedule a task for later or on repeat. The task runs automatically with full tools in its own agent chat (the same chat every time, so it remembers previous runs). Give ONE of: at ("YYYY-MM-DD HH:MM", user local time), daily ("HH:MM", optional days as numbers 0=Sun..6=Sat), every_minutes. task must be a complete self-contained instruction.',
  schema: { type: 'object', properties: { title: { type: 'string' }, task: { type: 'string' }, at: { type: 'string' }, daily: { type: 'string' }, days: { type: 'array', items: { type: 'integer' } }, every_minutes: { type: 'integer' } }, required: ['title', 'task'] },
  summarize: (a) => a.title || '',
  async run(a) {
    const when = a.at ? { type: 'once', at: schedLib.parseAt(a.at) } : a.daily ? { type: 'daily', time: a.daily, days: a.days || [] } : a.every_minutes ? { type: 'interval', minutes: a.every_minutes } : null;
    if (!when) return 'ERROR: give at, daily or every_minutes';
    const r = saveSchedule({ title: a.title, task: a.task, when }); if (r.error) return 'ERROR: ' + r.error;
    return `Scheduled "${a.title}". Next run: ${fmtWhen(r.next)}.`;
  }
});
tools.add({
  name: 'list_schedules', category: 'general', danger: false, description: 'List scheduled tasks with next run time.', schema: { type: 'object', properties: {} }, summarize: () => '',
  async run() { const l = schedList(); return l.length ? l.map((s) => `${s.id} · ${s.title} · ${schedLib.describe(s)} · ${s.enabled ? 'next ' + (s.next ? fmtWhen(s.next) : '—') : 'off'}`).join('\n') : 'No scheduled tasks.'; }
});
tools.add({
  name: 'cancel_schedule', category: 'general', danger: false, description: 'Delete a scheduled task by id or title.', schema: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' } } }, summarize: (a) => a.id || a.title || '',
  async run(a) { const before = schedList().length; settings.schedules = schedList().filter((s) => s.id !== a.id && !(a.title && s.title === a.title)); persist(); send('sched:update', pubSched()); return before === settings.schedules.length ? 'Not found.' : 'Deleted.'; }
});
// ---------- доступ агента к настройкам Jarvis ----------
const SECURITY_KEYS = ['access', 'allowAdmin', 'fullAutonomy', 'redactSecrets', 'autoApproveFiles', 'fsScope', 'workspace', 'toolToggles'];
const SETTINGS_DOC = 'Keys: language(auto|ru|en); accent(violet|blue|green|orange|pink); fontSize(sm|md|lg); sendKey(enter|ctrl-enter); reasoning(auto|off|low|medium|high); temperature(0..2 or null); maxTokens(256..64000); commandTimeoutSec(5..600); maxSteps(5..100); retryRounds(0..5); stepTimeoutSec(20..600); maxAgents(1..6); notify, stream, smartTools, memoryEnabled, skillsEnabled, skillsAuto, fastFinish (booleans); customInstructions (string); auto:{enabled,...}; look:{icon 0..16, glass 0..100, bg plain|gradient|aurora, radius 8|16|22, glow, agentCursor}; live:{voice, rate 0.5..2, pauseMs, speak, subtitles, lang auto|ru|en|hy, voiceGender f|m, bargeIn, sounds, autoSpeak, vision, tts edge|eleven|windows, hotkey}; perf:{disableGpu}(needs restart).';
const compactSettings = () => {
  const s = stripNoisy(publicSettings());
  s.providers = s.providers.map((p) => ({ id: p.id, name: p.name, kind: p.kind, model: p.model, hasKey: p.hasKey, connected: p.connected !== false, models: (p.models || []).length, active: p.id === settings.activeProviderId }));
  s.mcp = { servers: (settings.mcp.servers || []).map((x) => x.name || x.id) }; delete s.cloud; delete s.live.elevenKey;
  return s;
};
const diffKeys = (a, b, pre = '') => { const out = []; for (const k of new Set([...Object.keys(a || {}), ...Object.keys(b || {})])) { const x = a && a[k], y = b && b[k]; if (x && y && typeof x === 'object' && typeof y === 'object' && !Array.isArray(x)) out.push(...diffKeys(x, y, pre + k + '.')); else if (JSON.stringify(x) !== JSON.stringify(y)) out.push(pre + k); } return out; };
tools.add({
  name: 'get_settings', category: 'general', danger: false, description: 'Read the current Jarvis settings (no secrets). Use before changing anything. ' + SETTINGS_DOC, schema: { type: 'object', properties: {} }, summarize: () => '',
  async run() { return JSON.stringify(compactSettings(), null, 1).slice(0, 12000); }
});
tools.add({
  name: 'change_settings', category: 'general', danger: true,
  description: 'Change Jarvis settings. patch is an object with the keys to change. ' + SETTINGS_DOC + ' Security keys (access, allowAdmin, fullAutonomy, redactSecrets, autoApproveFiles, fsScope, workspace, toolToggles) need change_security_settings.',
  schema: { type: 'object', properties: { patch: { type: 'object' } }, required: ['patch'] },
  summarize: (a) => Object.keys(a.patch || {}).join(', '), preview: (a) => 'Изменить настройки Jarvis:\n\n' + JSON.stringify(a.patch, null, 1),
  async run(a) {
    const patch = { ...(a.patch || {}) }, blocked = SECURITY_KEYS.filter((k) => k in patch); for (const k of blocked) delete patch[k];
    const before = stripNoisy(compactSettings()); applySettingsPatch(patch); const changed = diffKeys(before, stripNoisy(compactSettings()));
    return (changed.length ? 'Changed: ' + changed.join(', ') : 'Nothing changed (unknown keys or same values).') + (blocked.length ? `\nNot changed (use change_security_settings): ${blocked.join(', ')}` : '');
  }
});
tools.add({
  name: 'change_security_settings', category: 'general', danger: true, noSession: true,
  description: 'Change security-related settings. ALWAYS asks the user, even in full-autonomy mode. Allowed keys: access (full|readonly), allowAdmin, fullAutonomy, redactSecrets, autoApproveFiles (booleans), fsScope (workspace|anywhere), workspace (folder path), toolToggles (object).',
  schema: { type: 'object', properties: { patch: { type: 'object' } }, required: ['patch'] },
  summarize: (a) => Object.keys(a.patch || {}).join(', '), preview: (a) => 'ИЗМЕНИТЬ НАСТРОЙКИ БЕЗОПАСНОСТИ Jarvis:\n\n' + JSON.stringify(a.patch, null, 1),
  async run(a) {
    const patch = {}; for (const k of SECURITY_KEYS) if (a.patch && k in a.patch) patch[k] = a.patch[k];
    if (!Object.keys(patch).length) return 'ERROR: no security keys given'; applySettingsPatch(patch); return 'Changed: ' + Object.keys(patch).join(', ');
  }
});
tools.add({
  name: 'select_model', category: 'general', danger: true,
  description: 'Switch the active provider and/or model in Jarvis (provider by name or id, model id optional). Use get_settings to see providers.', schema: { type: 'object', properties: { provider: { type: 'string' }, model: { type: 'string' } }, required: ['provider'] },
  summarize: (a) => `${a.provider}${a.model ? ' · ' + a.model : ''}`, preview: (a) => `Переключить Jarvis на ${a.provider}${a.model ? ', модель ' + a.model : ''}`,
  async run(a) {
    const q = String(a.provider).toLowerCase(), p = settings.providers.find((x) => x.id === a.provider || String(x.name).toLowerCase() === q) || settings.providers.find((x) => String(x.name).toLowerCase().includes(q));
    if (!p) return 'ERROR: provider not found. Use get_settings.';
    if (a.model && !(p.models || []).some((m) => m.id === a.model) && !(p.manualModels || []).includes(a.model)) return `ERROR: model not in list. Available: ${(p.models || []).slice(0, 25).map((m) => m.id).join(', ')}`;
    if (a.model) p.model = a.model; settings.activeProviderId = p.id; persist(); return `Active: ${p.name}${p.model ? ' · ' + p.model : ''}`;
  }
});
tools.add({
  name: 'add_provider', category: 'general', danger: true,
  description: 'Connect a new AI provider. Give an API key and/or a URL (API address, endpoint or site); the service and models are detected automatically.', schema: { type: 'object', properties: { url: { type: 'string' }, key: { type: 'string' }, name: { type: 'string' } } },
  summarize: (a) => a.name || a.url || 'по ключу', preview: (a) => `Подключить провайдера${a.url ? ' ' + a.url : ''}${a.name ? ' «' + a.name + '»' : ''}`,
  async run(a) {
    const det = await detectLib.detect({ url: a.url, key: a.key, presets: PRESETS }); if (!det.ok) return 'ERROR: ' + det.message;
    const p = upsertProvider({ presetId: det.presetId || 'custom', name: a.name || undefined, baseUrl: det.base, kind: det.kind, authStyle: det.authStyle, apiKey: a.key || '' });
    await refreshModels(p); persist(); return `Connected: ${p.name}, models: ${(p.models || []).length}${p.model ? ', selected ' + p.model : ''}`;
  }
});
tools.add({
  name: 'open_settings', category: 'general', danger: false,
  description: 'Open the Jarvis settings window on a section: providers, agent, voice, interface, skills, mcp, memory, security, data, cloud, monitor, diag.', schema: { type: 'object', properties: { tab: { type: 'string' } } }, summarize: (a) => a.tab || '',
  async run(a) { openSettingsWindow(a.tab || 'providers'); return 'Settings window opened.'; }
});
// ---------- Telegram: чтение входящих, ответы агента, инструменты ----------
const tgS = { offset: 0, inbox: [], seen: {}, timer: null, busy: false, started: 0 };
const tgCfg = () => settings.telegram || { chats: [] };
function tgRestart() {
  clearInterval(tgS.timer); tgS.timer = null; const c = tgCfg();
  if (!c.enabled || !c.token) return;
  tgS.started = Date.now(); tgS.timer = setInterval(tgPoll, 5000); if (tgS.timer.unref) tgS.timer.unref(); tgPoll();
}
async function tgPoll() {
  if (tgS.busy) return; tgS.busy = true;
  try {
    const c = tgCfg();
    for (const u of await tg.getUpdates(c.token, tgS.offset)) {
      tgS.offset = u.update_id + 1; const m = tg.parseUpdate(u); if (!m) continue;
      tgS.seen[m.chat.id] = { ...m.chat, last: m.date };
      if (!tg.isAllowed(c, m.chat.id) || !m.text) continue;
      tgS.inbox.push(m); if (tgS.inbox.length > 100) tgS.inbox.shift();
      if (c.autoReply && m.date > tgS.started - 120000 && !/^\/(start|help)\b/i.test(m.text)) tgAutoReply(m);
    }
  } catch { /* нет сети: повторим */ } finally { tgS.busy = false; }
}
function tgAutoReply(m) {                                  // сообщение из разрешённого чата → агент выполняет задание и отвечает в чат
  const c = tgCfg(); c.chatMap ||= {};
  let chat = c.chatMap[m.chat.id] ? getChat(c.chatMap[m.chat.id]) : null;
  if (!chat) { chat = ensureChat(crypto.randomBytes(8).toString('hex')); chat.agent = { name: 'Telegram · ' + m.chat.title, role: 'You receive tasks from Telegram. Reply concisely: your final message is sent back to the Telegram chat.', main: false, parentId: '', providerId: '', model: '' }; chat.title = chat.agent.name; chat.updated = Date.now(); store.saveChat(chat); c.chatMap[m.chat.id] = chat.id; persist(); send('chats:update', store.listChats()); }
  const r = startRun({ chatId: chat.id, text: `[Telegram, ${m.from || m.chat.title}] ${m.text}` });
  if (!r.ok) { tg.sendMessage(c.token, m.chat.id, 'Jarvis сейчас занят: ' + r.error).catch(() => {}); return; }
  r.done.then((text) => tg.sendMessage(c.token, m.chat.id, String(text || 'Готово.')).catch(() => {}));
}
ipcMain.handle('tg:test', async () => { try { const me = await tg.getMe(tgCfg().token); return { ok: true, bot: '@' + me.username, name: me.first_name }; } catch (e) { return { ok: false, error: e.message }; } });
ipcMain.handle('tg:discover', async () => {
  try { if (!tgS.timer) { for (const u of await tg.getUpdates(tgCfg().token, tgS.offset)) { tgS.offset = u.update_id + 1; const m = tg.parseUpdate(u); if (m) tgS.seen[m.chat.id] = { ...m.chat, last: m.date }; } } else await tgPoll(); }
  catch (e) { return { ok: false, error: e.message, chats: [] }; }
  return { ok: true, chats: Object.values(tgS.seen).sort((a, b) => b.last - a.last) };
});
ipcMain.handle('tg:sendTest', async (_e, id) => { try { await tg.sendMessage(tgCfg().token, id, 'Jarvis подключён к этому чату.'); return { ok: true }; } catch (e) { return { ok: false, error: e.message }; } });
tools.add({
  name: 'telegram_send', category: 'general', danger: true,
  description: 'Send a message to a Telegram chat or channel via the configured bot. Only chats allowed in Jarvis settings work. chat: id, @username or title (default: the first allowed chat).', schema: { type: 'object', properties: { text: { type: 'string' }, chat: { type: 'string' } }, required: ['text'] },
  summarize: (a) => String(a.text || '').slice(0, 60), preview: (a) => { const c = tg.resolveChat(tgCfg(), a.chat); return `Отправить в Telegram${c ? ' · ' + c.title : ''}:\n\n${String(a.text || '').slice(0, 600)}`; },
  async run(a) {
    const cfg = tgCfg(); if (!cfg.token) return 'ERROR: Telegram bot is not configured (Settings → Telegram).';
    const c = tg.resolveChat(cfg, a.chat); if (!c) return cfg.chats.length ? `ERROR: chat not allowed. Allowed: ${cfg.chats.map((x) => x.title).join(', ')}` : 'ERROR: no allowed chats configured (Settings → Telegram).';
    try { const ids = await tg.sendMessage(cfg.token, c.id, a.text); return `Sent to "${c.title}" (${ids.length} message${ids.length > 1 ? 's' : ''}).`; } catch (e) { return 'ERROR: ' + e.message; }
  }
});
tools.add({
  name: 'telegram_read', category: 'general', danger: false,
  description: 'Read recent incoming Telegram messages from the allowed chats (newest last). Needs the bot enabled in settings.', schema: { type: 'object', properties: { limit: { type: 'integer' }, chat: { type: 'string' } } }, summarize: (a) => a.chat || '',
  async run(a) {
    const cfg = tgCfg(); if (!cfg.enabled || !cfg.token) return 'ERROR: Telegram bot is not enabled (Settings → Telegram).';
    const c = a.chat ? tg.resolveChat(cfg, a.chat) : null, list = tgS.inbox.filter((m) => !c || m.chat.id === String(c.id)).slice(-Math.max(1, Math.min(50, a.limit || 15)));
    return list.length ? list.map((m) => `[${new Date(m.date).toLocaleString('ru-RU')}] ${m.chat.title} · ${m.from}: ${m.text}`).join('\n') : 'No new messages.';
  }
});
ipcMain.handle('app:version', () => app.getVersion());
ipcMain.handle('clipboard:write', async (_e, text) => {          // запись с проверкой: буфер на Windows может быть занят другой программой
  const t = String(text ?? ''), norm = (s) => String(s).replace(/\r\n/g, '\n');
  for (let i = 0; i < 6; i++) {
    try { clipboard.writeText(t); if (norm(clipboard.readText()) === norm(t)) return true; } catch { /* занято, повторим */ }
    await new Promise((r) => setTimeout(r, 90));
  }
  return false;
});
ipcMain.handle('live:subs', (_e, on) => { setSubs(on); return true; });
const pushLive = () => { if (liveWin && !liveWin.isDestroyed()) liveWin.webContents.send('live:settings', { ...settings.live, elevenKey: '', avatar: settings.avatar }); };
const setLive = (patch) => { Object.assign(settings.live, patch); persist(); pushLive(); };
const setAvatarLive = (patch) => { settings.avatar = { ...(settings.avatar || {}), ...patch }; persist(); pushLive(); send('settings:changed', publicSettings()); };
ipcMain.handle('live:menu', () => {
  if (!liveWin || liveWin.isDestroyed()) return false;
  const L = settings.live, A = settings.avatar || {};
  const radio = (label, key, value) => ({ label, type: 'radio', checked: (L[key] ?? '') === value || (key === 'rate' && Math.abs((L.rate || 1) - value) < 0.01), click: () => setLive({ [key]: value }) });
  const avFig = (id, label) => ({ label, type: 'radio', checked: (A.figure || 'visitor') === id && A.liveMode !== 'orb', click: () => setAvatarLive({ liveMode: 'visi', figure: id, head: '', body: '' }) });
  Menu.buildFromTemplate([
    { label: 'Микрофон: вкл/выкл   (Ctrl+Alt+M)', click: () => liveWin && liveWin.webContents.send('live:cmd', 'mute') },
    { label: 'Остановить ответ', click: () => liveWin && liveWin.webContents.send('live:cmd', 'stop') },
    { type: 'separator' },
    { label: 'Аватар (Visi)', submenu: [
      { label: 'Visi (кружок)', type: 'radio', checked: A.liveMode !== 'orb', click: () => setAvatarLive({ liveMode: 'visi' }) },
      { label: 'Классический шар', type: 'radio', checked: A.liveMode === 'orb', click: () => setAvatarLive({ liveMode: 'orb' }) },
      { type: 'separator' },
      avFig('visitor', 'Визитёр'),
      avFig('keeper', 'Хранитель'),
      avFig('sprout', 'Росток'),
      avFig('sentinel', 'Страж'),
      avFig('lantern', 'Фонарь'),
      avFig('flame', 'Искра'),
      avFig('warden', 'Смотритель'),
      { type: 'separator' },
      { label: 'Крупно лицо', type: 'radio', checked: (A.liveFraming || 'face') === 'face', click: () => setAvatarLive({ liveFraming: 'face' }) },
      { label: 'По пояс', type: 'radio', checked: A.liveFraming === 'bust', click: () => setAvatarLive({ liveFraming: 'bust' }) }
    ] },
    { label: 'Язык ответа', submenu: [radio('Авто (как говорите)', 'lang', 'auto'), radio('Русский', 'lang', 'ru'), radio('English', 'lang', 'en'), radio('Հայերեն', 'lang', 'hy')] },
    { label: 'Голос', submenu: [radio('Женский', 'voiceGender', 'f'), radio('Мужской', 'voiceGender', 'm')] },
    { label: 'Скорость речи', submenu: [0.8, 1, 1.2, 1.5].map((v) => radio(v + '×', 'rate', v)) },
    { type: 'separator' },
    { label: 'Субтитры', type: 'checkbox', checked: !!L.subtitles, click: (mi) => setSubs(mi.checked) },
    { label: 'Перебивать голосом (лучше в наушниках)', type: 'checkbox', checked: L.bargeIn !== false, click: (mi) => setLive({ bargeIn: mi.checked }) },
    { label: 'Видеть экран при каждой фразе', type: 'checkbox', checked: !!L.vision, click: (mi) => setLive({ vision: mi.checked }) },
    { label: 'Показать экран в следующей фразе', click: () => { liveShotNext = true; } },
    { label: 'Звуки микрофона', type: 'checkbox', checked: L.sounds !== false, click: (mi) => setLive({ sounds: mi.checked }) },
    { label: 'Поверх всех окон', type: 'checkbox', checked: liveWin.isAlwaysOnTop(), click: (mi) => liveWin.setAlwaysOnTop(mi.checked) },
    { type: 'separator' },
    { label: 'Открыть полное окно', click: () => { closeLive(); if (win) { win.show(); win.focus(); } } },
    { label: 'Выключить Live', click: () => closeLive() }
  ]).popup({ window: liveWin });
  return true;
});
ipcMain.handle('live:pin', (_e, on) => { if (liveWin && !liveWin.isDestroyed()) liveWin.setAlwaysOnTop(!!on); return !!on; });
function registerHotkey() {
  const gs = electron.globalShortcut; if (!gs) return;
  try { gs.unregister('Control+Alt+M'); if (settings.live?.hotkey !== false) gs.register('Control+Alt+M', () => { if (liveWin && !liveWin.isDestroyed()) liveWin.webContents.send('live:cmd', 'mute'); }); } catch { /* занято */ }
  try { gs.unregister('Control+Alt+Space'); if (settings.live?.hotkey !== false) gs.register('Control+Alt+Space', () => { liveWin && !liveWin.isDestroyed() ? closeLive() : openLive(); }); } catch { /* занято другим приложением */ }
}

// ---------- окно ----------

// ---------- IPC: навыки (Skills) ----------

const skillsState = () => ({ enabled: settings.skillsEnabled !== false, auto: settings.skillsAuto !== false, dir: skillsDir, items: skillsLib.scanSkills([skillsDir]).map((s) => ({ id: s.id, name: s.name, description: s.description, enabled: !(settings.skillsDisabled || []).includes(s.id), uses: ((settings.skillStats || {})[s.id] || {}).n || 0, last: ((settings.skillStats || {})[s.id] || {}).last || 0 })) });
ipcMain.handle('skills:list', () => skillsState());
ipcMain.handle('skills:toggle', (_e, { id, enabled }) => {
  const set = new Set(settings.skillsDisabled || []); enabled ? set.delete(id) : set.add(id); settings.skillsDisabled = [...set]; persist(); return skillsState();
});
ipcMain.handle('skills:import', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Папка со skill (внутри должен быть SKILL.md)', properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths[0]) return { ...skillsState(), canceled: true };
  try { await skillsLib.importSkill(r.filePaths[0], skillsDir); return skillsState(); } catch (e) { return { ...skillsState(), error: e.message }; }
});
let ghFound = [];
ipcMain.handle('skills:ghFind', async (_e, url) => {
  try { ghFound = await ghSkills.find(url); return { ok: true, items: ghFound.map((x, i) => ({ i, name: x.name, repo: x.owner + '/' + x.repo })) }; }
  catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('skills:ghInstall', async (_e, idx) => {
  const tmp = path.join(app.getPath('temp'), 'orbit-skills'); let added = 0; const errors = [];
  for (const i of idx || []) {
    const it = ghFound[i]; if (!it) continue;
    try {
      const dirs = it.kind === 'zip' ? await ghSkills.downloadZip(it, tmp) : [await ghSkills.download(it, tmp)];
      for (const d of dirs) { try { await skillsLib.importSkill(d, skillsDir); added++; } catch (e) { errors.push(`${path.basename(d)}: ${e.message}`); } }
    } catch (e) { errors.push(`${it.name}: ${e.message}`); }
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  return { ok: true, added, errors, ...skillsState() };
});
ipcMain.handle('skills:importZip', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'ZIP с навыками (внутри SKILL.md)', properties: ['openFile'], filters: [{ name: 'ZIP', extensions: ['zip'] }] });
  if (r.canceled || !r.filePaths[0]) return { ...skillsState(), canceled: true };
  const tmp = path.join(app.getPath('temp'), 'orbit-skills'); let added = 0; const errors = [];
  try {
    for (const d of await require('./core/zipskills').extractSkills(fs.readFileSync(r.filePaths[0]), tmp, path.basename(r.filePaths[0], '.zip'))) {
      try { await skillsLib.importSkill(d, skillsDir); added++; } catch (e) { errors.push(`${path.basename(d)}: ${e.message}`); }
    }
  } catch (e) { errors.push(e.message); }
  fs.rmSync(tmp, { recursive: true, force: true });
  return { ...skillsState(), added, error: errors[0] };
});
ipcMain.handle('skills:create', async (_e, d) => { try { await skillsLib.createSkill(skillsDir, d || {}); return skillsState(); } catch (e) { return { ...skillsState(), error: e.message }; } });
ipcMain.handle('skills:remove', async (_e, id) => {
  const dir = path.join(skillsDir, String(id).replace(/[\\/]/g, ''));
  if (path.dirname(dir) === skillsDir && fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  return skillsState();
});
ipcMain.handle('skills:open', async () => { fs.mkdirSync(skillsDir, { recursive: true }); await shell.openPath(skillsDir); });

// ---------- IPC: инспектор GitHub-репозиториев и генератор промптов ----------
ipcMain.handle('repo:inspect', async (_e, arg) => {
  const url = typeof arg === 'string' ? arg : (arg && arg.url) || '';
  const goal = (arg && typeof arg === 'object' && arg.goal) || '';
  try {
    const info = await repokit.inspectRepo(url);
    return { ...info, prompt: repokit.buildAgentPrompt(info, { goal }) };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('repo:saveExt', (_e, item) => {
  if (!item || !item.url) return settings.extensions || [];
  const list = Array.isArray(settings.extensions) ? settings.extensions : [];
  const key = String(item.fullName || item.url).toLowerCase();
  const next = list.filter((x) => String(x.fullName || x.url).toLowerCase() !== key);
  next.unshift({
    fullName: String(item.fullName || item.url).slice(0, 120),
    url: String(item.url).slice(0, 300),
    kind: String(item.kind || 'other').slice(0, 40),
    description: String(item.description || '').slice(0, 200),
    license: String(item.license || '').slice(0, 40),
    addedAt: Date.now()
  });
  settings.extensions = next.slice(0, 50); persist();
  return settings.extensions;
});
ipcMain.handle('repo:removeExt', (_e, url) => {
  const key = String(url || '').toLowerCase();
  settings.extensions = (settings.extensions || []).filter((x) => String(x.url || x.fullName).toLowerCase() !== key);
  persist(); return settings.extensions;
});

// ---------- IPC: память приложения (общая для всех моделей) ----------

const memoryState = () => ({ enabled: settings.memoryEnabled !== false, dir: memoryDir, notes: memoryLib.listNotes(memoryDir).map((n) => ({ name: n.name, title: n.title, content: n.content.slice(0, 1500), updated: n.updated })) });
ipcMain.handle('memory:list', () => memoryState());
ipcMain.handle('memory:save', async (_e, { title, content }) => { try { await memoryLib.saveNote(memoryDir, String(title || '').trim(), String(content || '').trim()); return memoryState(); } catch (e) { return { ...memoryState(), error: e.message }; } });
ipcMain.handle('memory:delete', async (_e, name) => { await memoryLib.deleteNote(memoryDir, name); return memoryState(); });
ipcMain.handle('memory:clear', async () => { await memoryLib.clearAll(memoryDir); return memoryState(); });
ipcMain.handle('memory:open', async () => { fs.mkdirSync(memoryDir, { recursive: true }); await shell.openPath(memoryDir); });

// ---------- IPC: MCP-серверы ----------

function mcpState() {
  return { servers: (settings.mcp.servers || []).map((s) => ({ ...s, env: Object.keys(s.env || {}) })), status: mcpMgr.status(), catalog: MCP_CATALOG };
}
const splitArgs = (s) => (Array.isArray(s) ? s.map(String) : [...String(s || '').matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]));
ipcMain.handle('mcp:state', () => mcpState());
ipcMain.handle('mcp:save', async (_e, s) => {
  const list = settings.mcp.servers; let cur = s.id && list.find((x) => x.id === s.id);
  if (!cur) { cur = { id: crypto.randomBytes(4).toString('hex'), env: {} }; list.push(cur); }
  Object.assign(cur, { name: String(s.name || '').trim() || 'server', command: String(s.command || '').trim(), args: splitArgs(s.args), trusted: !!s.trusted, enabled: s.enabled !== false });
  if (s.env && typeof s.env === 'object') cur.env = Object.fromEntries(Object.entries(s.env).filter(([k]) => k));
  persist();
  if (cur.enabled && (cur.command || cur.url)) mcpMgr.connect(cur).catch(() => {}); else await mcpMgr.disconnect(cur.id);
  return mcpState();
});
ipcMain.handle('mcp:remove', async (_e, id) => { await mcpMgr.disconnect(id); settings.mcp.servers = settings.mcp.servers.filter((s) => s.id !== id); persist(); return mcpState(); });
ipcMain.handle('mcp:toggle', async (_e, { id, enabled }) => {
  const s = settings.mcp.servers.find((x) => x.id === id); if (!s) return mcpState();
  s.enabled = !!enabled; persist();
  if (s.enabled) mcpMgr.connect(s).catch(() => {}); else await mcpMgr.disconnect(id);
  return mcpState();
});
ipcMain.handle('mcp:restart', (_e, id) => { const s = settings.mcp.servers.find((x) => x.id === id); if (s) mcpMgr.connect(s).catch(() => {}); return mcpState(); });
ipcMain.handle('mcp:import', (_e, text) => {
  try {
    for (const c of parseMcpConfig(text)) settings.mcp.servers.push({ id: crypto.randomBytes(4).toString('hex'), ...c, trusted: false, enabled: false });   // импортированные серверы выключены, пока вы их не включите
    persist(); return mcpState();
  } catch (e) { return { ...mcpState(), error: e.message }; }
});

// ---------- IPC: диагностика ----------

const runCmd = (cmd, args, { timeoutMs = 15000 } = {}) => new Promise((resolve) => execFile(cmd, args, { timeout: timeoutMs, windowsHide: true }, (err, out, serr) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, out: String(out || ''), err: String(serr || (err && err.message) || '') })));
ipcMain.handle('diag:run', async () => {
  const items = await runDiagnostics({ settings, platform: process.platform, workspace: workspaceRoot(settings), userData, log, run: runCmd, listModels, voiceInfo: () => ipcVoiceInfo(), orbitReachable: require('./core/providers').orbitReachable });
  return { items, report: formatReport(items) };
});
ipcMain.handle('diag:openLogs', async () => { fs.mkdirSync(log.dir, { recursive: true }); await shell.openPath(log.dir); });
ipcMain.handle('diag:errors', () => log.recent({ n: 30, level: 'error' }));
function ipcVoiceInfo() {
  const p = voiceProvider();
  return p && (byId(p.presetId)?.needsKey === false || p.apiKey) ? { ok: true, provider: p.name } : { ok: false, reason: 'Для голосового ввода подключите Groq (бесплатно) или OpenAI.' };
}

// ---------- IPC: облако (Supabase, сквозное шифрование) ----------

let cloudSession = null;
const sb = () => { const c = settings.cloud; if (!c.url || !c.anonKey) throw new Error('Укажите адрес проекта Supabase и ключ anon.'); return new cloud.Supabase({ url: c.url, anonKey: c.anonKey }); };
async function cloudEnsure() {
  if (cloudSession && cloudSession.expiresAt - Date.now() > 60000) return cloudSession;
  if (!settings.cloud.refreshToken) throw new Error('Сначала войдите в облачный аккаунт.');
  cloudSession = await sb().refresh(settings.cloud.refreshToken); settings.cloud.refreshToken = cloudSession.refreshToken; persist();
  return cloudSession;
}
const cloudStatus = () => ({ configured: !!(settings.cloud.url && settings.cloud.anonKey), signedIn: !!settings.cloud.refreshToken, email: settings.cloud.email, url: settings.cloud.url });
const cloudWrap = (fn) => async (_e, a) => { try { return { ok: true, ...(await fn(a || {})), status: cloudStatus() }; } catch (e) { log.warn('cloud', e.message); return { ok: false, error: e.message, status: cloudStatus() }; } };
const keepSession = (s, email) => { cloudSession = s; settings.cloud.refreshToken = s.refreshToken; settings.cloud.userId = s.userId; settings.cloud.email = email || s.email || settings.cloud.email; persist(); };
ipcMain.handle('cloud:status', () => cloudStatus());
ipcMain.handle('cloud:schema', () => cloud.SCHEMA_SQL);
ipcMain.handle('cloud:config', cloudWrap(({ url, anonKey }) => {
  const c = settings.cloud; const nu = String(url || '').trim().replace(/\/+$/, ''), nk = String(anonKey || '').trim();
  if (nu && !/^https:\/\//i.test(nu) && !/^http:\/\/(localhost|127\.0\.0\.1)/i.test(nu)) throw new Error('Адрес проекта должен начинаться с https://');
  if (nu !== c.url || nk !== c.anonKey) { c.refreshToken = ''; c.userId = ''; cloudSession = null; }
  c.url = nu; c.anonKey = nk; persist(); return {};
}));
ipcMain.handle('cloud:signUp', cloudWrap(async ({ email, password }) => { const r = await sb().signUp(String(email).trim(), String(password)); if (r.session) { keepSession(r.session, email); return { signedIn: true }; } return { needsConfirm: true }; }));
ipcMain.handle('cloud:signIn', cloudWrap(async ({ email, password }) => { keepSession(await sb().signIn(String(email).trim(), String(password)), String(email).trim()); return {}; }));
ipcMain.handle('cloud:signOut', cloudWrap(() => { cloudSession = null; settings.cloud.refreshToken = ''; settings.cloud.userId = ''; persist(); return {}; }));
ipcMain.handle('cloud:push', cloudWrap(async ({ passphrase }) => {
  if (String(passphrase || '').length < 8) throw new Error('Кодовая фраза — не короче 8 символов.');
  const s = await cloudEnsure(); const vault = cloud.collectVault(settings);
  await sb().putVault(s, cloud.encryptVault(vault, passphrase));
  return { providers: vault.providers.length };
}));
ipcMain.handle('cloud:pull', cloudWrap(async ({ passphrase, mode }) => {
  const s = await cloudEnsure(); const row = await sb().getVault(s);
  if (!row) throw new Error('В облаке ещё нет сохранённых данных — сначала отправьте их с другого устройства.');
  const res = cloud.applyVault(settings, cloud.decryptVault(row, String(passphrase || '')), mode === 'replace' ? 'replace' : 'merge');
  ensureOrbit(); persist(); send('settings:changed', publicSettings());
  return res;
}));

function openSettingsWindow(tab, sel) {                 // настройки открываются в собственном окне
  if (settingsWin && !settingsWin.isDestroyed()) { settingsWin.show(); settingsWin.focus(); if (tab) settingsWin.webContents.send('settings:goto', { tab, sel }); return; }
  settingsWin = new BrowserWindow({
    width: 1120, height: 800, minWidth: 780, minHeight: 540, backgroundColor: '#0b0c14', title: 'Jarvis — Настройки',
    icon: path.join(__dirname, '..', 'build', 'icon.ico'), autoHideMenuBar: true, show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  settingsWin.once('ready-to-show', () => settingsWin.show());
  settingsWin.on('closed', () => { settingsWin = null; });
  settingsWin.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  settingsWin.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file://')) { e.preventDefault(); if (/^https?:\/\//i.test(url)) shell.openExternal(url); } });
  settingsWin.loadFile(path.join(__dirname, 'renderer', 'index.html'), { hash: 'settings' + (tab ? ':' + tab + (sel ? ':' + sel : '') : '') });
  applyAppIcon();
}
ipcMain.handle('settings:open', (_e, a) => { openSettingsWindow(a && a.tab, a && a.sel); return true; });
ipcMain.handle('window:close', (e) => { try { const w = BrowserWindow.fromWebContents(e.sender); if (w) w.close(); } catch { /* ок */ } });

function createWindow() {
  win = new BrowserWindow({
    width: 1240, height: 800, minWidth: 900, minHeight: 600, backgroundColor: '#11131a', title: 'Jarvis',
    icon: path.join(__dirname, '..', 'build', 'icon.ico'), autoHideMenuBar: true, show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  win.once('ready-to-show', () => win.show());
  win.on('close', () => { if (settingsWin && !settingsWin.isDestroyed()) settingsWin.destroy(); });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file://')) { e.preventDefault(); if (/^https?:\/\//i.test(url)) shell.openExternal(url); } });
  win.webContents.on('before-input-event', (_e, i) => { if (i.type === 'keyDown' && (i.key === 'F12' || (i.control && i.shift && i.key.toLowerCase() === 'i'))) win.webContents.toggleDevTools(); });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(() => {
  overlay = createOverlay({ BrowserWindow, screen, enabled: () => settings.look && settings.look.agentCursor !== false, solid: GPU_OFF, nameOf: (id) => (chats.get(id) && chats.get(id).agent && chats.get(id).agent.name) || 'Jarvis' });
  const tt = setTimeout(() => { tgRestart(); verifyAll(); }, 4000); if (tt.unref) tt.unref();
  const st = setTimeout(() => { schedStartup(); const iv = setInterval(schedTick, 15000); if (iv.unref) iv.unref(); }, 3000); if (st.unref) st.unref();
  settings = store.loadSettings();
  ensureOrbit();
  mcpMgr.connectAll(settings.mcp.servers).catch(() => {});      // серверы MCP подключаются в фоне
  Menu.setApplicationMenu(null);
  // Микрофон нужен только для голосового ввода; всё остальное запрещено.
  const ses = electron.session?.defaultSession;
  if (ses) {
    ses.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'media'));
    ses.setPermissionCheckHandler((_wc, permission) => permission === 'media');
  }
  createWindow();
  registerHotkey();
  // Фоновая проверка Jarvis Free: узнаём, отвечает ли он и умеет ли вызывать инструменты.
  const orbitP = settings.providers.find((p) => p.presetId === 'orbit');
  if (orbitP && !process.env.ORBIT_TEST) setTimeout(() => { runCheck(orbitP, 'orbit').then(persist).catch(() => {}); }, 2500).unref?.();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('before-quit', () => { try { mcpMgr.stopAll(); overlay && overlay.clear(); localInst && localInst.stop(); } catch { /* ок */ } });
app.on('will-quit', () => { try { electron.globalShortcut?.unregisterAll(); } catch { /* ок */ } setTimeout(() => app.exit(0), 2500); });   // страховка: не оставаться в диспетчере задач
app.on('window-all-closed', () => { for (const r of runs.values()) r.ac.abort(); mcpMgr.stopAll(); app.quit(); });
