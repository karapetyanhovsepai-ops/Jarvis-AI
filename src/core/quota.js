'use strict';
// Остатки у провайдеров: из заголовков лимитов (OpenAI-стиль, Groq, Anthropic) и из API баланса (OpenRouter, DeepSeek).
const H = (h, k) => { try { return h.get ? h.get(k) : h[k]; } catch { return null; } };
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(+v) ? null : +v);

function parseRate(headers) {
  const g = (...ks) => { for (const k of ks) { const v = H(headers, k); if (v !== null && v !== undefined) return v; } return null; };
  const r = { reqRem: num(g('x-ratelimit-remaining-requests', 'anthropic-ratelimit-requests-remaining')), reqLim: num(g('x-ratelimit-limit-requests', 'anthropic-ratelimit-requests-limit')),
    tokRem: num(g('x-ratelimit-remaining-tokens', 'anthropic-ratelimit-tokens-remaining')), tokLim: num(g('x-ratelimit-limit-tokens', 'anthropic-ratelimit-tokens-limit')),
    reset: g('x-ratelimit-reset-requests', 'x-ratelimit-reset-tokens', 'retry-after') };
  return r.reqRem === null && r.tokRem === null ? null : r;
}
const k = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1000 ? (n / 1000).toFixed(n < 1e4 ? 1 : 0) + 'k' : String(n));
function rateText(q) {
  if (!q) return '';
  const parts = [];
  if (q.reqRem !== null) parts.push(`запросов: ${k(q.reqRem)}${q.reqLim ? ' из ' + k(q.reqLim) : ''}`);
  if (q.tokRem !== null) parts.push(`токенов: ${k(q.tokRem)}${q.tokLim ? ' из ' + k(q.tokLim) : ''}`);
  return parts.join(' · ') + (q.reset ? ` (сброс: ${q.reset})` : '');
}
function pct(q) {
  if (!q) return null;
  if (q.tokRem !== null && q.tokLim) return Math.round((q.tokRem / q.tokLim) * 100);
  if (q.reqRem !== null && q.reqLim) return Math.round((q.reqRem / q.reqLim) * 100);
  return null;
}

async function fetchBalance(p, f = fetch) {
  const base = String(p.baseUrl || '').replace(/\/+$/, ''); let host = ''; try { host = new URL(base).host; } catch { return null; }
  if (!p.apiKey) return null;
  const get = async (url) => { const r = await f(url, { headers: { authorization: `Bearer ${p.apiKey}`, 'User-Agent': 'Jarvis' }, signal: AbortSignal.timeout(8000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };
  if (/openrouter\.ai$/.test(host)) {
    const d = (await get(`${base}/key`)).data || {};
    const used = num(d.usage) ?? 0, lim = num(d.limit), rem = num(d.limit_remaining);
    return { text: lim === null ? `использовано $${used.toFixed(2)}, лимита нет${d.is_free_tier ? ' (бесплатный уровень)' : ''}` : `осталось $${(rem ?? lim - used).toFixed(2)} из $${lim.toFixed(2)}`, pct: lim ? Math.round(((rem ?? lim - used) / lim) * 100) : null };
  }
  if (/deepseek\.com$/.test(host)) {
    const d = await get('https://api.deepseek.com/user/balance'), b = (d.balance_infos || [])[0];
    if (!b) return null;
    return { text: `баланс ${b.total_balance} ${b.currency}${d.is_available === false ? ' (недоступно)' : ''}`, pct: null };
  }
  return null;
}
module.exports = { parseRate, rateText, pct, fetchBalance };
