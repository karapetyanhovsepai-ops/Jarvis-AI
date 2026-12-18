'use strict';
// Отложенные и повторяющиеся задания: «в 17:00 включи …», «каждый день в 10:00 веди канал», «каждые 30 минут …».
// when: { type: 'once', at: <мс> } | { type: 'daily', time: 'HH:MM', days: [0..6] } | { type: 'interval', minutes: N }
function nextRun(s, from = Date.now()) {
  const w = s.when || {};
  if (w.type === 'once') return w.at > from ? w.at : null;
  if (w.type === 'interval') { const m = Math.max(1, +w.minutes || 60); return (s.lastRun || from) + m * 60000 > from ? (s.lastRun || from) + m * 60000 : from + m * 60000; }
  if (w.type === 'daily') {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(w.time || '')); if (!m) return null;
    const days = Array.isArray(w.days) && w.days.length ? w.days : [0, 1, 2, 3, 4, 5, 6];
    for (let i = 0; i < 8; i++) { const d = new Date(from); d.setDate(d.getDate() + i); d.setHours(+m[1], +m[2], 0, 0); if (d.getTime() > from && days.includes(d.getDay())) return d.getTime(); }
  }
  return null;
}
const isDue = (s, now = Date.now()) => !!s.enabled && !!s.next && s.next <= now;
const DAY = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
function describe(s) {
  const w = s.when || {};
  if (w.type === 'once') return 'один раз ' + new Date(w.at).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' });
  if (w.type === 'interval') return `каждые ${w.minutes} мин`;
  if (w.type === 'daily') return `${w.time} · ` + (!w.days || w.days.length === 7 || !w.days.length ? 'каждый день' : w.days.map((d) => DAY[d]).join(', '));
  return '';
}
// Разбор значения «at»: «2026-12-17 17:00» (местное время) или ISO
function parseAt(v) { const s = String(v || '').trim().replace(' ', 'T'); const d = new Date(/T\d{2}:\d{2}$/.test(s) ? s + ':00' : s); return Number.isFinite(d.getTime()) ? d.getTime() : null; }
module.exports = { nextRun, isDue, describe, parseAt };
