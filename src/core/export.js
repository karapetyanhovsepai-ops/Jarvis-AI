'use strict';
// Экспорт чата в Markdown.
const fence = (s) => '```\n' + String(s).replace(/```/g, "'''") + '\n```';
const clip = (s, n) => { s = String(s || ''); return s.length > n ? s.slice(0, n) + '\n… (сокращено)' : s; };

function chatToMarkdown(chat) {
  const out = [`# ${chat.title || 'Чат'}`, '', `_Экспорт Jarvis · ${new Date(chat.updated || Date.now()).toLocaleString('ru-RU')}_`, ''];
  const results = new Map((chat.history || []).filter((m) => m.role === 'tool').map((m) => [m.id, m]));
  for (const m of chat.history || []) {
    if (m.role === 'user') out.push('## Вы', '', m.text || '', m.imageCount || m.images?.length ? `\n_(изображений: ${m.imageCount || m.images.length})_` : '', '');
    else if (m.role === 'assistant') {
      if (m.text) out.push('## Jarvis', '', m.text, '');
      for (const c of m.toolCalls || []) {
        const r = results.get(c.id);
        out.push(`> Инструмент **${c.name}** ${clip(c.args, 300).replace(/\n/g, ' ')}`, '');
        if (r) out.push('<details><summary>Результат' + (r.denied ? ' (отклонено)' : '') + '</summary>', '', fence(clip(r.text, 3000)), '', '</details>', '');
      }
    }
  }
  return out.filter((l) => l !== undefined).join('\n').replace(/\n{3,}/g, '\n\n');
}
module.exports = { chatToMarkdown };
