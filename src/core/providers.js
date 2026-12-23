'use strict';
// Адаптеры провайдеров: OpenAI-совместимый и Anthropic Messages API.
// Внутренний формат истории:
//   {role:'user', text}
//   {role:'assistant', text, toolCalls:[{id,name,args}]}
//   {role:'tool', id, name, text, denied?, images?:[{mime,b64}]}

const { charSize, fitHistory, slimTools } = require('./context');
const { byId: presetById } = require('./presets');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const trimSlash = (u) => String(u || '').replace(/\/+$/, '');

const HTTP_HINT = { 401: 'ключ не принят: проверьте, что он скопирован целиком и подходит этому сервису', 403: 'доступ запрещён: ключ без нужных прав, регион недоступен или не оплачен тариф',
  404: 'адрес не найден: проверьте Base URL (обычно заканчивается на /v1) и название модели', 429: 'лимит запросов исчерпан, подождите или смените модель/ключ', 402: 'нужна оплата или кончились кредиты' };
function errText(status, raw) {
  const hint = HTTP_HINT[status] ? ` — ${HTTP_HINT[status]}` : '';
  try {
    const j = JSON.parse(raw);
    const e = j.error ?? j;
    const msg = typeof e === 'string' ? e : e.message || e.error?.message || (Array.isArray(j) ? j[0]?.error?.message : null);
    if (msg) return `HTTP ${status}: ${msg}${hint}`;
  } catch { /* не JSON */ }
  return `HTTP ${status}${hint}${/^\s*</.test(raw) ? ' (сервер вернул веб-страницу: адрес указан не на API)' : ': ' + String(raw).slice(0, 300)}`;
}

function netError(e, url) {
  if (e.name === 'AbortError') return e;
  const code = e.cause?.code || e.code || '';
  const host = (() => { try { return new URL(url).host; } catch { return url; } })();
  return new Error(`Нет связи с ${host}${code ? ` (${code})` : ''}: ${e.cause?.message || e.message}`);
}

let headerSink = null;                          // main подписывается, чтобы видеть лимиты и ошибки 429 по хостам
const setHeaderSink = (fn) => { headerSink = fn; };
async function http(url, init, { retries = 2, signal } = {}) {
  for (let a = 0; ; a++) {
    let res;
    try { res = await fetch(url, { ...init, signal }); }
    catch (e) {
      if (signal?.aborted) throw e;
      if (a < retries) { await sleep(700 * (a + 1)); continue; }
      throw netError(e, url);
    }
    try { headerSink && headerSink(url, res.status, res.headers); } catch { /* мониторинг не должен ломать запрос */ }
    if ((res.status === 429 || res.status >= 500) && a < retries) { await res.arrayBuffer().catch(() => {}); await sleep(1200 * (a + 1)); continue; }
    return res;
  }
}

function headers(p, extra = {}) {
  const h = { 'content-type': 'application/json', ...extra };
  if (p.kind === 'anthropic') { h['x-api-key'] = p.apiKey || ''; h['anthropic-version'] = '2023-06-01'; }
  else if (p.apiKey && p.authStyle === 'x-api-key') h['x-api-key'] = p.apiKey;
  else if (p.apiKey && p.authStyle === 'api-key') h['api-key'] = p.apiKey;
  else if (p.apiKey && p.authStyle !== 'none') h.authorization = `Bearer ${p.apiKey}`;
  return h;
}

async function* sse(res) {
  const dec = new TextDecoder();
  let buf = '';
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true }).replace(/\r\n/g, '\n');
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i); buf = buf.slice(i + 2);
      const data = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
      if (data) yield data;
    }
  }
  if (buf.trim().startsWith('data:')) yield buf.trim().slice(5).trimStart();
}

// ---------- список моделей ----------

const OPENAI_NON_CHAT = /embed|moderation|whisper|tts|dall-e|davinci|babbage|transcribe|realtime|audio|image|search|sora/i;

async function listModels(p, signal) {                // + модели, добавленные вручную (если у сервиса нет списка моделей)
  const r = await listModelsRaw(p, signal), manual = (p.manualModels || []).map((id) => ({ id, name: id }));
  if (!manual.length) return r;
  const have = new Set(r.models.map((m) => m.id));
  return { models: [...r.models, ...manual.filter((m) => !have.has(m.id))], error: r.models.length ? r.error : '' };
}
async function listModelsRaw(p, signal) {
  if (p.localManaged) return { models: p.models || [], error: '' };                // встроенная локальная модель: список известен, сервер не трогаем
  if (p.presetId === 'orbit') return { models: [{ id: 'orbit', name: 'orbit', free: true, toolsHint: true }], error: '' };
  const base = trimSlash(p.baseUrl);
  try {
    if (p.kind === 'anthropic') {
      const res = await http(`${base}/v1/models?limit=1000`, { headers: headers(p) }, { signal });
      const raw = await res.text();
      if (!res.ok) return { models: [], error: errText(res.status, raw) };
      const j = JSON.parse(raw);
      return { models: (j.data || []).map((m) => ({ id: m.id, name: m.display_name || m.id })), error: '' };
    }
    const res = await http(`${base}/models`, { headers: headers(p) }, { signal });
    const raw = await res.text();
    if (!res.ok) return { models: [], error: errText(res.status, raw) };
    const j = JSON.parse(raw);
    const arr = Array.isArray(j) ? j : j.data || j.models || [];
    const isOpenAI = /api\.openai\.com/.test(base);
    const out = [];
    for (const m of arr) {
      let id = typeof m === 'string' ? m : m.id || m.name;
      if (!id) continue;
      id = String(id).replace(/^models\//, '');
      if (isOpenAI && OPENAI_NON_CHAT.test(id)) continue;
      const item = { id, name: id };
      if (m && m.pricing && String(m.pricing.prompt) === '0' && String(m.pricing.completion) === '0') item.free = true;
      if (id.endsWith(':free')) item.free = true;
      if (m && Array.isArray(m.supported_parameters)) item.toolsHint = m.supported_parameters.includes('tools');
      out.push(item);
    }
    if (presetById(p.presetId)?.gateway) {
      // Роутер отдаёт сотни моделей: сначала «auto» и комбо (id без префикса провайдера), дальше остальные.
      for (const m of out) { const src = arr.find((x) => x && String(x.id).replace(/^models\//, '') === m.id); if (m.id === 'auto' || /^combo/.test((src && src.owned_by) || '') || !m.id.includes('/')) m.combo = true; }
      out.sort((a, b) => (b.id === 'auto') - (a.id === 'auto') || (b.combo ? 1 : 0) - (a.combo ? 1 : 0) || a.id.localeCompare(b.id));
    } else out.sort((a, b) => a.id.localeCompare(b.id));
    return { models: out, error: '' };
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    return { models: [], error: e.message };
  }
}

// ---------- преобразование истории ----------

function toOpenAI(system, history) {
  const msgs = [];
  if (system) msgs.push({ role: 'system', content: system });
  let pendingImages = [];
  const flushImages = () => {
    if (!pendingImages.length) return;
    const content = [{ type: 'text', text: 'Изображения из результата инструмента выше:' }];
    for (const im of pendingImages) content.push({ type: 'image_url', image_url: { url: `data:${im.mime};base64,${im.b64}` } });
    msgs.push({ role: 'user', content });
    pendingImages = [];
  };
  for (const m of history) {
    if (m.role !== 'tool') flushImages();
    if (m.role === 'user') {
      if (m.images?.length) {
        const content = m.text ? [{ type: 'text', text: m.text }] : [];
        for (const im of m.images) content.push({ type: 'image_url', image_url: { url: `data:${im.mime};base64,${im.b64}` } });
        msgs.push({ role: 'user', content });
      } else msgs.push({ role: 'user', content: m.text });
    } else if (m.role === 'assistant') {
      if (m.toolCalls?.length) {
        msgs.push({
          role: 'assistant', content: m.text || null,
          tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.args || '{}' } }))
        });
      } else msgs.push({ role: 'assistant', content: m.text || '' });
    } else if (m.role === 'tool') {
      msgs.push({ role: 'tool', tool_call_id: m.id, content: m.denied ? 'USER DENIED THIS ACTION. Do not retry.' : (m.text || '(empty)') });
      if (m.images?.length) pendingImages.push(...m.images);
    }
  }
  flushImages();
  return msgs;
}

function toAnthropic(history) {
  const wire = [];
  let cur = null;
  const block = (role, b) => {
    if (!cur || cur.role !== role) { cur = { role, content: [] }; wire.push(cur); }
    cur.content.push(b);
  };
  for (const m of history) {
    if (m.role === 'user') {
      for (const im of m.images || []) block('user', { type: 'image', source: { type: 'base64', media_type: im.mime, data: im.b64 } });
      if (m.text || !(m.images || []).length) block('user', { type: 'text', text: m.text || '(без текста)' });
    } else if (m.role === 'assistant') {
      if (m.text) block('assistant', { type: 'text', text: m.text });
      for (const c of m.toolCalls || []) {
        let input = {}; try { input = JSON.parse(c.args || '{}'); } catch { /* пусто */ }
        block('assistant', { type: 'tool_use', id: c.id, name: c.name, input });
      }
    } else if (m.role === 'tool') {
      const content = [{ type: 'text', text: m.denied ? 'USER DENIED THIS ACTION. Do not retry.' : (m.text || '(empty)') }];
      for (const im of m.images || []) content.push({ type: 'image', source: { type: 'base64', media_type: im.mime, data: im.b64 } });
      block('user', { type: 'tool_result', tool_use_id: m.id, content, is_error: !!m.denied });
    }
  }
  return wire;
}

// ---------- чат ----------

function toolsFor(p, tools) {
  if (!tools?.length) return undefined;
  return p.kind === 'anthropic'
    ? tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema }))
    : tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } }));
}

const newId = () => 'call_' + Math.random().toString(36).slice(2, 12) + Date.now().toString(36);

async function chat(p, opts) {
  const { model } = opts;
  const idleMs = p.presetId === 'orbit' ? 15 * 60 * 1000 : (opts.idleMs ?? 90000);   // у Jarvis свои тайм-ауты на попытку
  const base = trimSlash(p.baseUrl);
  const mdl = model || p.model;
  // Если от модели нет ни байта дольше idleMs — прерываем и сообщаем, а не ждём вечно.
  const ac = new AbortController();
  let timedOut = false, timer;
  const touch = () => { clearTimeout(timer); timer = setTimeout(() => { timedOut = true; ac.abort(); }, idleMs); };
  const onAbort = () => ac.abort();
  opts.signal?.addEventListener('abort', onAbort);
  touch();
  const clean = Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined));
  const o = { maxTokens: 8192, stream: true, retries: 2, ...clean, signal: ac.signal, onActivity: touch, onText: (t) => { touch(); opts.onText?.(t); } };
  try {
    if (p.presetId === 'orbit') return await orbitChat(o);
    return p.kind === 'anthropic' ? await chatAnthropic(p, base, mdl, o) : await chatOpenAI(p, base, mdl, o);
  } catch (e) {
    if (timedOut && !opts.signal?.aborted) return { text: '', toolCalls: [], error: `Модель не отвечает ${Math.round(idleMs / 1000)} с (зависла или слишком долго «думает»)` };
    throw e;
  } finally { clearTimeout(timer); opts.signal?.removeEventListener('abort', onAbort); }
}


// ---------- Jarvis Free: встроенная бесплатная модель без ключа ----------
// «orbit» — не одна конкретная модель, а имя для пула бесплатных публичных моделей без ключа
// (сервис Pollinations). Список актуальных моделей запрашивается при работе, пробуем по порядку;
// если одна не ответила — берём следующую, удачную запоминаем. Ключи в приложение НЕ вшиты.
// Источники пула (бесплатные, без ключа):
//  • Pollinations «Classic API» — публичный сервис без регистрации (лимит запроса 16 000 символов);
//  • OpenCode Zen — публичный шлюз OpenCode: бесплатные модели (id с суффиксом -free) принимают «ключ» public.
// Обе службы общие и бесплатные: могут тормозить, менять модели и использовать запросы для обучения.
const POLLINATIONS = { id: 'pollinations', label: 'Pollinations', discoveryUrl: 'https://text.pollinations.ai/models', chatBase: 'https://text.pollinations.ai/openai', apiKey: '', maxChars: 14500, maxModels: 4,
  prefer: ['openai', 'openai-fast', 'gemini-fast', 'mistral', 'qwen-coder', 'deepseek', 'llama'], defaults: ['openai', 'openai-fast', 'mistral'] };
const OPENCODE_ZEN = { id: 'zen', label: 'OpenCode Zen', discoveryUrl: 'https://opencode.ai/zen/v1/models', chatBase: 'https://opencode.ai/zen/v1', apiKey: 'public', maxChars: 120000, maxModels: 3,
  prefer: [], defaults: [], only: /-free$/ };
const ORBIT = { upstreams: [POLLINATIONS, OPENCODE_ZEN], ttlMs: 10 * 60 * 1000, maxAttempts: 6 };
let orbitCache = new Map(), orbitLastGood = '';
function configureOrbit(o = {}) {
  const { upstreams, discoveryUrl, chatBase, maxChars, ...rest } = o;
  Object.assign(ORBIT, rest);
  if (upstreams) ORBIT.upstreams = upstreams;
  else if (discoveryUrl || chatBase || maxChars) {     // совместимость: переопределяем первый источник и оставляем только его
    ORBIT.upstreams = [{ ...POLLINATIONS, ...(discoveryUrl ? { discoveryUrl } : {}), ...(chatBase ? { chatBase } : {}), ...(maxChars ? { maxChars } : {}) }];
  }
  orbitCache = new Map(); orbitLastGood = '';
}

async function orbitModels(up = ORBIT.upstreams[0]) {
  const hit = orbitCache.get(up.id);
  if (hit && hit.list.length && Date.now() - hit.at < ORBIT.ttlMs) return hit.list;
  let names = [];
  try {
    const headers = up.apiKey ? { authorization: `Bearer ${up.apiKey}` } : {};
    const res = await fetch(up.discoveryUrl, { headers, signal: AbortSignal.timeout(8000) });
    if (res.ok) {
      const j = await res.json();
      const arr = Array.isArray(j) ? j : j.data || j.models || [];
      names = arr.filter((m) => typeof m === 'string' || (m && m.tools !== false && !m.audio && !/image|video|audio|tts/i.test(m.type || '')))
        .map((m) => (typeof m === 'string' ? m : m.name || m.id)).filter(Boolean);
    }
  } catch { /* нет связи — используем список по умолчанию */ }
  if (up.only) names = names.filter((n) => up.only.test(n));
  const prefer = up.prefer || [];
  const rank = (n) => { const i = prefer.indexOf(n); return i < 0 ? 99 : i; };
  const list = [...new Set([...names.filter((n) => prefer.includes(n)).sort((a, b) => rank(a) - rank(b)), ...(up.defaults || []), ...names.filter((n) => !prefer.includes(n))])].slice(0, 5);
  orbitCache.set(up.id, { at: Date.now(), list });
  return list;
}

// Анонимные сервисы отвечают по одному запросу с IP: свои запросы к Jarvis ставим в очередь.
let orbitQueue = Promise.resolve();
const withOrbitLock = (fn) => { const run = orbitQueue.then(fn, fn); orbitQueue = run.catch(() => {}); return run; };

async function orbitAttempt(up, m, o, onText) {
  // Своё ограничение на каждую попытку: «молчащую» модель не ждём — берём следующую.
  const ac = new AbortController(); let timedOut = false, timer;
  const arm = () => { clearTimeout(timer); timer = setTimeout(() => { timedOut = true; ac.abort(); }, ORBIT.attemptMs ?? 30000); };
  const onAbort = () => ac.abort(); o.signal?.addEventListener('abort', onAbort);
  arm();
  try {
    return await chatOpenAI({ kind: 'openai', baseUrl: up.chatBase, apiKey: up.apiKey || '' }, trimSlash(up.chatBase), m, { ...o, signal: ac.signal, onText, retries: ORBIT.retries ?? 1, onActivity: () => { arm(); o.onActivity?.(); } });
  } catch (e) {
    if (timedOut && !o.signal?.aborted) return { text: '', toolCalls: [], error: `не ответила за ${Math.round((ORBIT.attemptMs ?? 30000) / 1000)} с` };
    throw e;
  } finally { clearTimeout(timer); o.signal?.removeEventListener('abort', onAbort); }
}

// Подгоняет запрос под лимит конкретного источника (у Pollinations — 16 000 символов вместе с инструментами).
function fitRequest(o, max) {
  const tools = slimTools(o.tools);
  const toolsLen = JSON.stringify(toolsFor({ kind: 'openai' }, tools) || []).length;
  let budget = max - String(o.system || '').length - toolsLen;
  let hist = fitHistory(o.history, Math.max(800, budget));
  for (let i = 0; i < 8; i++) {      // оценка по символам занижает служебную разметку JSON — уточняем по реальному размеру
    const real = JSON.stringify(toOpenAI(o.system, hist)).length + toolsLen;
    if (real <= max) break;
    budget = Math.max(400, budget - (real - max) - 150);
    hist = fitHistory(o.history, budget);
  }
  return { ...o, tools: tools.length ? tools : undefined, history: hist };
}

function orbitChat(o0) {
  return withOrbitLock(async () => {
    if (o0.signal?.aborted) { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }
    const plan = [];
    for (const up of ORBIT.upstreams) for (const m of (await orbitModels(up)).slice(0, up.maxModels || 4)) plan.push({ up, m, key: `${up.id}:${m}` });
    const good = plan.findIndex((x) => x.key === orbitLastGood);
    if (good > 0) plan.unshift(...plan.splice(good, 1));
    let emitted = false, lastErr = '';
    const onText = (t) => { emitted = true; o0.onText?.(t); };
    for (const { up, m, key } of plan.slice(0, ORBIT.maxAttempts || 6)) {
      o0.onStatus?.(`Jarvis Free (${up.label}): жду ответ модели «${m}» (бесплатный сервис, возможна очередь)…`);
      const r = await orbitAttempt(up, m, fitRequest(o0, up.maxChars ?? ORBIT.maxChars ?? 14500), onText);
      if (!r.error) { orbitLastGood = key; return r; }
      lastErr = r.error;
      if (emitted) return r;        // часть ответа уже показана — не дублируем
    }
    return { text: '', toolCalls: [], error: `Jarvis Free сейчас недоступен (${String(lastErr).slice(0, 160)}). Это публичный бесплатный сервис — повторите позже или подключите свой ключ (бесплатно: OpenRouter, Groq, Gemini).` };
  });
}

// Модели, которые понимают «уровень рассуждения» (reasoning_effort).
const REASONING_MODEL = /(^|[\/:-])(o[134](-|$)|gpt-5|gpt-oss|gemini-(2\.5|[3-9])|deepseek-r1|deepseek-reasoner|qwen3|grok-[34]|magistral|glm-4\.[5-9]|kimi-k2)/i;
const noReasoning = new Set();   // модели, которые отвергли параметр — больше не шлём

async function chatOpenAI(p, base, model, { system, history, tools, signal, onText, maxTokens, stream, retries, onActivity, temperature, reasoning }) {
  const body = { model, messages: toOpenAI(system, history), stream };
  const t = toolsFor(p, tools); if (t) body.tools = t;
  if (maxTokens) body.max_tokens = maxTokens;
  if (typeof temperature === 'number') body.temperature = temperature;
  if (reasoning && REASONING_MODEL.test(model) && !noReasoning.has(model)) {
    const eff = reasoning === 'off' ? (/gemini-2\.5-(flash|flash-lite)/i.test(model) ? 'none' : '') : reasoning;
    if (eff) { if (/openrouter\.ai/.test(base)) body.reasoning = { effort: eff }; else body.reasoning_effort = eff; }
  }
  const post = () => http(`${base}/chat/completions`, { method: 'POST', headers: headers(p), body: JSON.stringify(body) }, { signal, retries });
  let res = await post();
  // Некоторые модели отвергают отдельные параметры — убираем их и повторяем (до трёх раз).
  for (let i = 0; i < 3 && res.status === 400; i++) {
    const raw = await res.text();
    if (/max_completion_tokens/.test(raw) && body.max_tokens) { body.max_completion_tokens = body.max_tokens; delete body.max_tokens; }
    else if ((body.reasoning_effort || body.reasoning) && /reason|unknown|unsupported|unrecognized|extra|not permitted|invalid/i.test(raw)) { delete body.reasoning_effort; delete body.reasoning; noReasoning.add(model); }
    else if (body.temperature !== undefined && /temperature/i.test(raw)) { delete body.temperature; }
    else return { text: '', toolCalls: [], error: errText(400, raw) };
    res = await post();
  }
  if (!res.ok) return { text: '', toolCalls: [], error: errText(res.status, await res.text()) };

  let text = '';
  const calls = [];
  const ctype = res.headers.get('content-type') || '';
  if (!stream || ctype.includes('application/json')) {
    const j = JSON.parse(await res.text());
    const msg = j.choices?.[0]?.message || {};
    text = typeof msg.content === 'string' ? msg.content : '';
    for (const c of msg.tool_calls || []) calls.push({ id: c.id, name: c.function?.name, args: normArgs(c.function?.arguments) });
    if (text) onText?.(text);
  } else {
    for await (const data of sse(res)) {
      onActivity?.();
      if (data === '[DONE]') break;
      let j; try { j = JSON.parse(data); } catch { continue; }
      if (j.error) return { text, toolCalls: [], error: errText(200, JSON.stringify(j)) };
      const d = j.choices?.[0]?.delta;
      if (!d) continue;
      if (typeof d.content === 'string' && d.content) { text += d.content; onText?.(d.content); }
      for (const tc of d.tool_calls || []) {
        let i = tc.index;
        if (i === undefined) i = tc.id ? calls.length : Math.max(0, calls.length - 1);
        calls[i] ||= { id: '', name: '', args: '' };
        if (tc.id) calls[i].id = tc.id;
        if (tc.function?.name) calls[i].name += tc.function.name;
        if (tc.function?.arguments !== undefined) calls[i].args += typeof tc.function.arguments === 'string' ? tc.function.arguments : JSON.stringify(tc.function.arguments);
      }
    }
  }
  const toolCalls = calls.filter((c) => c && c.name).map((c) => ({ id: c.id || newId(), name: c.name, args: normArgs(c.args) }));
  return { text, toolCalls, error: '' };
}

function normArgs(a) {
  if (a == null) return '{}';
  if (typeof a === 'object') return JSON.stringify(a);
  const s = String(a).trim();
  return s.length ? s : '{}';
}

async function chatAnthropic(p, base, model, { system, history, tools, signal, onText, maxTokens, stream, retries, onActivity, temperature }) {
  const root = base.replace(/\/v1$/, '');
  const body = { model, max_tokens: maxTokens || 8192, messages: toAnthropic(history), stream };
  if (typeof temperature === 'number') body.temperature = Math.min(1, Math.max(0, temperature));
  if (system) body.system = system;
  const t = toolsFor(p, tools); if (t) body.tools = t;
  const res = await http(`${root}/v1/messages`, { method: 'POST', headers: headers(p), body: JSON.stringify(body) }, { signal, retries });
  if (!res.ok) return { text: '', toolCalls: [], error: errText(res.status, await res.text()) };

  let text = '';
  const toolCalls = [];
  if (!stream) {
    const j = JSON.parse(await res.text());
    for (const b of j.content || []) {
      if (b.type === 'text') { text += b.text; onText?.(b.text); }
      else if (b.type === 'tool_use') toolCalls.push({ id: b.id || newId(), name: b.name, args: normArgs(b.input) });
    }
    return { text, toolCalls, error: '' };
  }
  const blocks = {};
  for await (const data of sse(res)) {
    onActivity?.();
    let j; try { j = JSON.parse(data); } catch { continue; }
    if (j.type === 'error') return { text, toolCalls: [], error: errText(200, JSON.stringify(j)) };
    if (j.type === 'content_block_start') blocks[j.index] = { type: j.content_block.type, id: j.content_block.id, name: j.content_block.name, json: '' };
    else if (j.type === 'content_block_delta') {
      if (j.delta.type === 'text_delta') { text += j.delta.text; onText?.(j.delta.text); }
      else if (j.delta.type === 'input_json_delta' && blocks[j.index]) blocks[j.index].json += j.delta.partial_json;
    }
  }
  for (const k of Object.keys(blocks).sort((a, b) => a - b)) {
    const b = blocks[k];
    if (b.type === 'tool_use') toolCalls.push({ id: b.id || newId(), name: b.name, args: normArgs(b.json) });
  }
  return { text, toolCalls, error: '' };
}

// ---------- проверка модели ----------
// Один небольшой запрос с инструментом-пустышкой: понимаем, работает ли модель
// и умеет ли она вызывать инструменты (это нужно для управления ПК).

const PING_TOOL = { name: 'ping', description: 'Call this tool to confirm it works.', schema: { type: 'object', properties: {}, required: [] } };

async function checkModel(p, modelId, signal) {
  const t0 = Date.now();
  const history = [{ role: 'user', text: 'Call the ping tool now.' }];
  const run = (tools) => chat(p, { model: modelId, system: 'You are a connectivity test.', history, tools, signal, maxTokens: 64, stream: false });
  try {
    let r = await run([PING_TOOL]);
    if (r.error && /tool|function/i.test(r.error) && /(not support|unsupported|invalid|does not|no endpoints)/i.test(r.error)) {
      r = await run(undefined);
      if (!r.error) return { ok: true, tools: false, ms: Date.now() - t0, error: '' };
    }
    if (r.error) return { ok: false, tools: false, ms: Date.now() - t0, error: r.error };
    return { ok: true, tools: r.toolCalls.length > 0, ms: Date.now() - t0, error: '' };
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    return { ok: false, tools: false, ms: Date.now() - t0, error: e.message };
  }
}

// ---------- распознавание речи (голосовой ввод) ----------
// Работает через /audio/transcriptions: так умеют OpenAI и Groq (у Groq бесплатно).
function defaultSttModel(p) {
  const base = String(p.baseUrl || '');
  if (/groq\.com/.test(base)) return 'whisper-large-v3-turbo';
  if (/openai\.com/.test(base)) return 'whisper-1';
  return 'whisper-1';
}

async function transcribe(p, { bytes, mime = 'audio/webm', model, language, prompt, signal }) {
  const base = trimSlash(p.baseUrl);
  const ext = /ogg/.test(mime) ? 'ogg' : /mp4|m4a/.test(mime) ? 'm4a' : /wav/.test(mime) ? 'wav' : 'webm';
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: mime }), `voice.${ext}`);
  form.append('model', model || defaultSttModel(p));
  if (language) form.append('language', language);
  if (prompt) form.append('prompt', prompt);
  form.append('response_format', 'json');
  let res;
  try { res = await fetch(`${base}/audio/transcriptions`, { method: 'POST', headers: p.apiKey ? { authorization: `Bearer ${p.apiKey}` } : {}, body: form, signal }); }
  catch (e) { if (e.name === 'AbortError') throw e; return { text: '', error: netError(e, base).message }; }
  const raw = await res.text();
  if (!res.ok) return { text: '', error: errText(res.status, raw) };
  try { return { text: String(JSON.parse(raw).text || '').trim(), error: '' }; } catch { return { text: '', error: 'Неожиданный ответ сервера распознавания' }; }
}

// Отвечает ли хотя бы один источник бесплатных моделей Jarvis (для диагностики).
async function orbitReachable() {
  for (const up of ORBIT.upstreams) {
    try { const r = await fetch(up.discoveryUrl, { headers: up.apiKey ? { authorization: `Bearer ${up.apiKey}` } : {}, signal: AbortSignal.timeout(6000) }); if (r.ok) return true; } catch { /* следующий */ }
  }
  return false;
}

module.exports = { setHeaderSink, orbitReachable, REASONING_MODEL, listModels, chat, checkModel, transcribe, defaultSttModel, toOpenAI, toAnthropic, errText, configureOrbit, orbitModels };
