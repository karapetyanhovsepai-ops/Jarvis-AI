'use strict';
// Память авто-режима: какие модели и провайдеры сейчас недоступны (лимит, ошибка, нет ключа) и как часто модели отвечают успешно.
// Модель, у которой кончился лимит, откладывается на время и не выбирается повторно, пока не пройдёт пауза.
const MIN = 60000;
const LIMIT = /\b429\b|rate.?limit|too many|resource.?exhausted|overloaded|capacity|tokens? per|requests? per|slow down|try again/i;
const BIG = /daily|per day|quota|credit|billing|insufficient|\b402\b|exceeded your|out of|balance|free tier|limit reached/i;
const AUTH = /\b401\b|invalid api key|incorrect api key|unauthorized|authentication/i;
const MISSING = /\b404\b|not found|does not exist|no endpoints|unknown model|model_not_found|decommissioned|deprecated/i;
const SERVER = /\b5\d\d\b|timeout|timed out|econn|fetch failed|network|socket|bad gateway|unavailable/i;
const PERM = /\b403\b|forbidden|not allowed|permission|access denied|region/i;

function classify(error) {
  const e = String(error || '');
  if (BIG.test(e) && (LIMIT.test(e) || /quota|credit|billing|insufficient|402|balance/i.test(e))) return 'quota';
  if (LIMIT.test(e)) return 'limit';
  if (AUTH.test(e)) return 'auth';
  if (MISSING.test(e)) return 'missing';
  if (PERM.test(e)) return 'denied';
  if (SERVER.test(e)) return 'server';
  return 'other';
}
const REASON = { quota: 'лимит или баланс исчерпан', limit: 'временный лимит запросов', auth: 'ключ не принят', missing: 'модель недоступна', denied: 'доступ запрещён', server: 'сервис не отвечает' };

class Health {
  constructor(now = () => Date.now()) { this.now = now; this.models = new Map(); this.provs = new Map(); }
  _m(pid, model) { const k = pid + '|' + model; if (!this.models.has(k)) this.models.set(k, { ok: 0, fail: 0, fails: 0, cool: 0, kind: '', ms: 0, last: '', name: model }); return this.models.get(k); }
  _p(pid) { if (!this.provs.has(pid)) this.provs.set(pid, { strikes: [], cool: 0, kind: '', name: pid }); return this.provs.get(pid); }
  retryAfterMs(error) { const m = /retry[- ]?after[^0-9]{0,6}(\d+(?:\.\d+)?)|in (\d+(?:\.\d+)?)\s?s\b|(\d+)\s?(?:sec|seconds)\b/i.exec(String(error || '')); const s = m && parseFloat(m[1] || m[2] || m[3]); return s ? Math.min(6 * 3600, s) * 1000 : 0; }
  record({ providerId, providerName, model, ok, error, ms }) {
    const m = this._m(providerId, model), p = this._p(providerId), now = this.now(); if (providerName) p.name = providerName;
    if (ok) { m.ok++; m.fails = 0; m.cool = 0; m.kind = ''; m.ms = m.ms ? m.ms * 0.7 + (ms || 0) * 0.3 : (ms || 0); p.strikes = []; return; }
    const kind = classify(error); m.fail++; m.last = String(error || '').slice(0, 160); if (kind === 'other') return;
    m.fails++; m.kind = kind;
    const ra = this.retryAfterMs(error), esc = Math.min(6, m.fails - 1);
    let wait = kind === 'quota' ? Math.max(60 * MIN, ra) : kind === 'limit' ? Math.max(ra, MIN * 2 ** esc) : kind === 'missing' ? 24 * 60 * MIN : kind === 'server' ? 2 * MIN * 2 ** esc : kind === 'denied' ? 6 * 60 * MIN : 30 * MIN;
    wait = Math.min(wait, 24 * 60 * MIN); m.cool = now + wait;
    if (kind === 'auth') { p.cool = now + 30 * MIN; p.kind = 'auth'; return; }                         // ключ не принят — весь провайдер
    p.strikes = p.strikes.filter((t) => t > now - 10 * MIN); p.strikes.push(now);
    if (p.strikes.length >= 3 && (kind === 'limit' || kind === 'quota' || kind === 'server')) { p.cool = now + Math.min(wait, 60 * MIN); p.kind = kind; }   // три сбоя подряд у разных моделей — пауза у провайдера
  }
  cooling(pid, model) {
    const now = this.now(), p = this.provs.get(pid), m = this.models.get(pid + '|' + model);
    if (p && p.cool > now) return { until: p.cool, kind: p.kind, scope: 'provider' };
    if (m && m.cool > now) return { until: m.cool, kind: m.kind, scope: 'model' };
    return null;
  }
  okRate(pid, model) { const m = this.models.get(pid + '|' + model); return m && m.ok + m.fail >= 3 ? m.ok / (m.ok + m.fail) : 0.9; }
  reset(pid) { for (const k of [...this.models.keys()]) if (!pid || k.startsWith(pid + '|')) this.models.delete(k); if (pid) this.provs.delete(pid); else this.provs.clear(); }
  snapshot() {
    const now = this.now(), out = [];
    for (const [pid, p] of this.provs) if (p.cool > now) out.push({ providerId: pid, name: p.name, model: '', until: p.cool, reason: REASON[p.kind] || 'пауза' });
    for (const [k, m] of this.models) if (m.cool > now) { const pid = k.split('|')[0], p = this.provs.get(pid); if (!(p && p.cool > now)) out.push({ providerId: pid, name: (p && p.name) || pid, model: m.name, until: m.cool, reason: REASON[m.kind] || 'пауза', detail: m.last }); }
    return out.sort((a, b) => a.until - b.until);
  }
}
module.exports = { Health, classify, REASON };
