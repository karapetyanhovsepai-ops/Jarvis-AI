'use strict';
// Telegram-бот: отправка сообщений, чтение входящих, поиск чатов. Доступ только к чатам из списка разрешённых.
const API = 'https://api.telegram.org';

async function call(token, method, body, f = fetch, timeout = 15000) {
  if (!token) throw new Error('Не указан токен бота');
  let r;
  try { r = await f(`${API}/bot${token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(timeout) }); }
  catch (e) { throw new Error('Нет связи с Telegram: ' + (e.cause && e.cause.code || e.message)); }
  let j = null; try { j = await r.json(); } catch { /* не JSON */ }
  if (!j || !j.ok) {
    const d = (j && j.description) || ('HTTP ' + r.status);
    const hint = /Unauthorized/i.test(d) ? ' — токен неверный: скопируйте его заново у @BotFather' : /chat not found/i.test(d) ? ' — чат не найден: напишите боту первым или добавьте бота в чат/канал' : /not enough rights|have no rights|forbidden/i.test(d) ? ' — у бота нет прав: сделайте его администратором канала или группы' : /Too Many Requests/i.test(d) ? ' — слишком часто, подождите' : '';
    throw new Error(d + hint);
  }
  return j.result;
}

const split = (t, n = 4000) => { const out = []; let s = String(t); while (s.length > n) { let k = s.lastIndexOf('\n', n); if (k < n * 0.5) k = s.lastIndexOf(' ', n); if (k < n * 0.5) k = n; out.push(s.slice(0, k)); s = s.slice(k).replace(/^\s+/, ''); } if (s) out.push(s); return out; };

async function sendMessage(token, chatId, text, f = fetch) {
  const ids = [];
  for (const part of split(text)) { const r = await call(token, 'sendMessage', { chat_id: chatId, text: part, disable_web_page_preview: false }, f); ids.push(r.message_id); }
  return ids;
}
const getMe = (token, f) => call(token, 'getMe', {}, f);
async function getUpdates(token, offset, f) { return call(token, 'getUpdates', { offset, limit: 50, timeout: 0, allowed_updates: ['message', 'channel_post', 'my_chat_member'] }, f, 20000); }

// Разбор обновления: { chat:{id,title,type}, from, text, date, id } или null
function parseUpdate(u) {
  const m = u.message || u.channel_post || (u.my_chat_member && { chat: u.my_chat_member.chat, from: u.my_chat_member.from, text: '', date: u.my_chat_member.date });
  if (!m || !m.chat) return null;
  const c = m.chat, title = c.title || [c.first_name, c.last_name].filter(Boolean).join(' ') || (c.username ? '@' + c.username : String(c.id));
  return { chat: { id: String(c.id), title, type: c.type }, from: m.from ? (m.from.username ? '@' + m.from.username : [m.from.first_name, m.from.last_name].filter(Boolean).join(' ')) : '', text: m.text || m.caption || '', date: (m.date || 0) * 1000, id: u.update_id };
}
const isAllowed = (cfg, chatId) => (cfg.chats || []).some((c) => String(c.id) === String(chatId) || (c.username && '@' + String(c.username).replace(/^@/, '') === String(chatId)));
// Какой чат имеется в виду: id, @имя или название из списка разрешённых; по умолчанию — первый
function resolveChat(cfg, q) {
  const list = cfg.chats || []; if (!list.length) return null;
  if (!q) return list[0];
  const s = String(q).toLowerCase();
  return list.find((c) => String(c.id) === String(q) || String(c.title || '').toLowerCase() === s || ('@' + String(c.username || '').replace(/^@/, '')).toLowerCase() === s) || list.find((c) => String(c.title || '').toLowerCase().includes(s)) || null;
}
module.exports = { call, split, sendMessage, getMe, getUpdates, parseUpdate, isAllowed, resolveChat };
