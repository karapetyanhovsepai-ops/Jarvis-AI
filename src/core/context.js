'use strict';
// Управление размером запроса: сжатие истории и упрощение описаний инструментов.
// Нужно, в частности, для бесплатных сервисов с жёстким лимитом (у Jarvis Free — 16 000 символов).

const sizeOf = (m) => (m.text || '').length + (m.toolCalls || []).reduce((n, c) => n + (c.name || '').length + (c.args || '').length + 40, 0) + 30;
const charSize = (h) => h.reduce((n, m) => n + sizeOf(m), 0);

function truncTools(h, max) {
  return h.map((m) => {
    if (m.role !== 'tool') return m;
    const c = { ...m, images: undefined };
    if ((c.text || '').length > max) c.text = c.text.slice(0, max) + '\n…[сокращено]';
    return c;
  });
}

// Группы сообщений, которые нельзя разрывать: ответ с вызовами инструментов + их результаты.
function groups(h) {
  const gs = [];
  for (let i = 0; i < h.length; i++) {
    const m = h[i];
    if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length) {
      const g = [m]; let j = i + 1;
      while (j < h.length && h[j].role === 'tool') g.push(h[j++]);
      gs.push(g); i = j - 1;
    } else gs.push([m]);
  }
  return gs;
}

// Возвращает историю, не превышающую maxChars: сначала сокращает результаты инструментов,
// потом выбрасывает самые старые группы (первое сообщение пользователя сохраняется).
function fitHistory(history, maxChars) {
  if (charSize(history) <= maxChars) return history;
  for (const lim of [3000, 1200, 500, 200]) {
    const t = truncTools(history, lim);
    if (charSize(t) <= maxChars) return t;
  }
  const gs = groups(truncTools(history, 200));
  const first = gs.length && gs[0].length === 1 && gs[0][0].role === 'user' ? gs.shift() : null;
  const note = { role: 'user', text: '[Ранняя часть диалога сокращена, чтобы уместиться в лимит модели. Продолжай задачу по последним сообщениям.]' };
  let dropped = false;
  while (gs.length > 1 && charSize([...(first ? first[0] ? [first[0]] : [] : []), note, ...gs.flat()]) > maxChars) { gs.shift(); dropped = true; }
  const out = [...(first ? [first[0]] : []), ...(dropped ? [note] : []), ...gs.flat()];
  // Крайний случай: одно огромное сообщение.
  if (charSize(out) > maxChars) {
    const k = out.length - 1;
    const over = charSize(out) - maxChars + 50;
    out[k] = { ...out[k], text: (out[k].text || '').slice(0, Math.max(200, (out[k].text || '').length - over)) };
  }
  return out;
}

function firstSentence(s, max) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  const m = /^(.+?[.!?])(\s|$)/.exec(t);
  const r = m ? m[1] : t;
  return r.length > max ? r.slice(0, max - 1) + '…' : r;
}
function slimSchema(s) {
  if (!s || typeof s !== 'object') return s;
  const o = {};
  for (const k of ['type', 'enum', 'required']) if (s[k] !== undefined) o[k] = s[k];
  if (s.properties) { o.properties = {}; for (const [k, v] of Object.entries(s.properties)) o.properties[k] = slimSchema(v); }
  if (s.items) o.items = slimSchema(s.items);
  return o;
}
// Короткие описания инструментов: экономит тысячи символов в каждом запросе.
const slimTools = (tools) => (tools || []).map((t) => ({ name: t.name, description: firstSentence(t.description, 90), schema: slimSchema(t.schema) }));

module.exports = { charSize, fitHistory, slimTools, firstSentence };
