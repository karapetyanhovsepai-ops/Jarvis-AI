'use strict';
// Автоопределение провайдера: по ссылке (база, эндпоинт или страница сервиса) и/или по ключу.
// Пробует типичные варианты адреса и способы авторизации и объясняет, что именно не так.
const SUFFIX = /\/(chat\/completions|completions|responses|embeddings|models|messages|v1\/messages)\/?$/i;
const trim = (s) => String(s).replace(/\/+$/, '');

function normalizeUrl(input) {
  let s = String(input || '').trim().replace(/^["'<]+|["'>]+$/g, '');
  if (!s) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = (/^(localhost|127\.|192\.168\.|10\.|0\.0\.0\.0)|^[^/]+:\d{2,5}(\/|$)/i.test(s) ? 'http://' : 'https://') + s;
  let u; try { u = new URL(s); } catch { return ''; }
  let path = trim(u.pathname); for (let i = 0; i < 2; i++) path = path.replace(SUFFIX, '');
  return trim(u.origin + path);
}

// Варианты базового адреса, от самого вероятного
function candidates(input) {
  const base = normalizeUrl(input); if (!base) return [];
  const u = new URL(base), out = [], add = (b, kind = 'openai') => { b = trim(b); if (!out.some((x) => x.base === b && x.kind === kind)) out.push({ base: b, kind }); };
  const hasVer = /\/(v\d+(beta)?|openai|api\/paas\/v\d|compatibility\/v\d)(\/|$)/i.test(u.pathname);
  add(base);
  if (!hasVer) add(base + '/v1');
  if (u.pathname !== '/' && u.pathname !== '') { add(u.origin + '/v1'); add(u.origin); }
  const labels = u.hostname.split('.');
  if (labels.length >= 2 && !/^(api|inference|llm)\b/.test(labels[0]) && !/^\d/.test(u.hostname) && !/localhost/.test(u.hostname)) {
    const root = labels.slice(-2).join('.'), api = 'https://api.' + (labels[0] === 'docs' || labels[0] === 'www' || labels[0] === 'platform' ? root : labels.slice(-3).join('.').replace(/^(?=[^.]+\.[^.]+$)/, ''));
    add(api + '/v1'); add(api);
  }
  if (/anthropic|claude/i.test(base) || /\/messages/i.test(String(input))) add(base, 'anthropic');
  return out.slice(0, 9);
}

// По началу ключа — какой это сервис (пресеты), либо перебор нескольких
const KEY_HINTS = [
  [/^sk-or-/, ['openrouter']], [/^gsk_/, ['groq']], [/^AIza/, ['gemini']], [/^sk-ant-/, ['anthropic']], [/^nvapi-/, ['nvidia']], [/^hf_/, ['huggingface']],
  [/^csk-/, ['cerebras']], [/^xai-/, ['xai']], [/^pplx-/, ['perplexity']], [/^(ghp_|github_pat_)/, ['github']], [/^cpk_/, ['chutes']],
  [/^sk-(proj|svcacct)-/, ['openai']], [/^sk-/, ['openai', 'deepseek', 'moonshot', 'siliconflow', 'dashscope', 'zai']], [/^fw_/, ['fireworks']]
];
const NOT_LLM = [[/^org_[0-9a-f]{6,}/i, 'Это ключ Bland AI. Bland управляет голосовыми телефонными звонками (адрес api.bland.ai), а не чат-моделями, поэтому как провайдер языковой модели он не подключается. Для чата возьмите ключ другого сервиса.']];
function guessByKey(key) {
  const k = String(key || '').trim();
  for (const [re, msg] of NOT_LLM) if (re.test(k)) return { notLlm: msg, presets: [] };
  for (const [re, ids] of KEY_HINTS) if (re.test(k)) return { presets: ids };
  return { presets: [] };
}

function authHeaders(style, key, kind) {
  const h = { 'User-Agent': 'Jarvis', accept: 'application/json' };
  if (kind === 'anthropic') { h['x-api-key'] = key; h['anthropic-version'] = '2023-06-01'; return h; }
  if (!key || style === 'none') return h;
  if (style === 'x-api-key') h['x-api-key'] = key; else if (style === 'api-key') h['api-key'] = key; else h.authorization = `Bearer ${key}`;
  return h;
}
const modelsOf = (j) => (Array.isArray(j) ? j : j && (j.data || j.models) || []).map((m) => (typeof m === 'string' ? m : m && (m.id || m.name))).filter(Boolean).map((x) => String(x).replace(/^models\//, ''));

async function probeOne(base, kind, key, style, f, timeout) {
  const url = kind === 'anthropic' ? `${base}/v1/models?limit=100` : `${base}/models`;
  try {
    const r = await f(url, { headers: authHeaders(style, key, kind), signal: AbortSignal.timeout(timeout), redirect: 'follow' });
    const ct = String(r.headers && r.headers.get ? r.headers.get('content-type') || '' : ''), text = await r.text();
    let j = null; try { j = JSON.parse(text); } catch { /* не JSON */ }
    return { url, status: r.status, json: !!j, models: j ? modelsOf(j) : [], isHtml: /html/i.test(ct) || /^\s*</.test(text), body: text.slice(0, 160) };
  } catch (e) { return { url, status: 0, net: String(e.cause && e.cause.code || e.name === 'TimeoutError' ? 'timeout' : e.message || e), models: [] }; }
}

// Эндпоинта /models может не быть: проверяем, отвечает ли чат (ошибка 400/401/422 тоже значит «адрес верный»)
async function probeChat(base, key, style, f, timeout) {
  try {
    const r = await f(`${base}/chat/completions`, { method: 'POST', headers: { ...authHeaders(style, key, 'openai'), 'content-type': 'application/json' }, body: JSON.stringify({ model: 'test', messages: [{ role: 'user', content: 'hi' }], max_tokens: 1 }), signal: AbortSignal.timeout(timeout) });
    const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch { /* */ }
    return { url: `${base}/chat/completions`, status: r.status, json: !!j, exists: !!j && [200, 400, 401, 403, 404, 422, 429].includes(r.status) && !(r.status === 404 && !/model/i.test(text)) };
  } catch { return { exists: false }; }
}

async function detect({ url, key, presets = [] } = {}, f = fetch, { timeout = 7000 } = {}) {
  const tried = [], k = String(key || '').trim(), g = guessByKey(k);
  let cands = url ? candidates(url) : [];
  if (!url) {
    if (g.notLlm) return { ok: false, reason: 'notllm', message: g.notLlm, tried };
    const byId = Object.fromEntries(presets.map((p) => [p.id, p]));
    cands = g.presets.map((id) => byId[id]).filter((p) => p && p.baseUrl).map((p) => ({ base: trim(p.baseUrl), kind: p.kind || 'openai', presetId: p.id }));
    if (!cands.length) return { ok: false, reason: 'nourl', message: 'Не удалось узнать сервис по ключу. Вставьте ссылку: адрес API (обычно заканчивается на /v1) или страницу сервиса.', tried };
  }
  if (!cands.length) return { ok: false, reason: 'badurl', message: 'Не похоже на ссылку. Пример: https://api.example.com/v1', tried };
  const styles = k ? ['bearer', 'x-api-key', 'api-key'] : ['none'];
  let authSeen = null, notFound = 0, htmlSeen = 0, netErr = null;
  for (let i = 0; i < cands.length; i += 4) {                         // небольшими пачками, чтобы не ждать каждый адрес по очереди
    const batch = await Promise.all(cands.slice(i, i + 4).map(async (c) => {
      let r = await probeOne(c.base, c.kind, k, styles[0], f, timeout), style = styles[0];
      if ((r.status === 401 || r.status === 403) && k && c.kind !== 'anthropic') for (const st of styles.slice(1)) { const r2 = await probeOne(c.base, c.kind, k, st, f, timeout); if (r2.status === 200 && r2.json) { r = r2; style = st; break; } }
      return { c, r, style };
    }));
    for (const { c, r, style } of batch) {
      tried.push({ url: r.url, status: r.status, note: r.net || (r.isHtml ? 'страница сайта, а не API' : '') });
      if (r.status === 200 && r.json && r.models.length) return { ok: true, base: c.base, kind: c.kind, authStyle: style, presetId: c.presetId, models: r.models, tried };
      if (r.status === 401 || r.status === 403) authSeen = authSeen || { c, r };
      else if (r.status === 404 || r.status === 405) notFound++;
      else if (r.isHtml) htmlSeen++;
      else if (r.status === 0) netErr = netErr || r.net;
    }
  }
  // /models нет — проверим чат на самых вероятных адресах
  for (const c of cands.filter((x) => x.kind === 'openai').slice(0, 3)) {
    for (const st of styles) { const r = await probeChat(c.base, k, st, f, timeout); tried.push({ url: r.url || `${c.base}/chat/completions`, status: r.status || 0, note: 'проверка чата' }); if (r.exists && r.status !== 401 && r.status !== 403) return { ok: true, base: c.base, kind: 'openai', authStyle: st, models: [], manualModel: true, tried }; }
  }
  if (authSeen) return { ok: false, reason: 'auth', base: authSeen.c.base, kind: authSeen.c.kind, tried, message: k ? 'Адрес найден, но сервер отклонил ключ (401/403). Проверьте, что ключ скопирован целиком, без пробелов, не просрочен и выдан для этого сервиса.' : 'Адрес найден, но нужен API-ключ. Вставьте ключ и повторите.' };
  if (netErr) return { ok: false, reason: 'network', tried, message: netErr === 'timeout' ? 'Сервер не ответил за 7 секунд. Проверьте интернет, VPN и адрес.' : `Не удалось подключиться (${netErr}). Проверьте адрес, интернет и VPN.` };
  if (htmlSeen && htmlSeen >= notFound) return { ok: false, reason: 'html', tried, message: 'По этой ссылке открывается сайт, а не API. Найдите в документации сервиса «Base URL» или «API endpoint» (часто api.<сайт>/v1) и вставьте его.' };
  return { ok: false, reason: 'notfound', tried, message: 'API по этому адресу не найден (404). Вставьте адрес из документации сервиса, обычно он заканчивается на /v1. Сервис должен поддерживать OpenAI-совместимый формат (chat/completions) или Anthropic Messages.' };
}
module.exports = { normalizeUrl, candidates, guessByKey, detect, authHeaders };
