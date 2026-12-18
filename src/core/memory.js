'use strict';
// Постоянная память агента: обычные Markdown-файлы в папке memory. Индекс MEMORY.md попадает в подсказку.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

const slug = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9а-яё]+/gi, '-').replace(/^-|-$/g, '').slice(0, 60);
const file = (dir, name) => path.join(dir, slug(name) + '.md');

async function rebuildIndex(dir) {
  const items = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.md') && x !== 'MEMORY.md').sort()) {
    const t = fs.readFileSync(path.join(dir, f), 'utf8');
    const title = (/^#\s+(.+)$/m.exec(t) || [])[1] || f.replace(/\.md$/, '');
    const first = (t.split('\n').find((l) => l.trim() && !l.startsWith('#')) || '').slice(0, 120);
    items.push(`- [${title}](${f}) — ${first}`);
  }
  await fsp.writeFile(path.join(dir, 'MEMORY.md'), '# Память Jarvis\n\n' + items.join('\n') + '\n', 'utf8');
}

function listNotes(dir) {
  try {
    return fs.readdirSync(dir).filter((f) => f.endsWith('.md') && f !== 'MEMORY.md').sort().map((f) => {
      const full = path.join(dir, f); const t = fs.readFileSync(full, 'utf8');
      return { name: f.replace(/\.md$/, ''), title: (/^#\s+(.+)$/m.exec(t) || [])[1] || f.replace(/\.md$/, ''), content: t.replace(/^#\s+.+\n+/, '').trim(), updated: fs.statSync(full).mtimeMs };
    });
  } catch { return []; }
}

const MEMORY_RULES = 'Memory rules: this memory belongs to the Jarvis app and is shared by every AI model. Use it as facts about the user. When the user states a lasting personal fact or preference (name, favourite things, projects, habits) or asks you to remember something, save it with memory_save (one short fact per note) and tell them briefly.';

// Небольшая память включается в подсказку целиком (модели не нужно ничего читать), большая — в виде индекса.
function memoryPrompt(dir) {
  const notes = listNotes(dir);
  if (!notes.length) return MEMORY_RULES + '\nThe memory is currently empty.';
  const total = notes.reduce((n, x) => n + x.content.length + x.title.length, 0);
  if (total <= 3000) return MEMORY_RULES + '\nWhat you remember about the user:\n' + notes.map((n) => `- ${n.title}: ${n.content.replace(/\s+/g, ' ')}`).join('\n');
  const idx = fs.existsSync(path.join(dir, 'MEMORY.md')) ? fs.readFileSync(path.join(dir, 'MEMORY.md'), 'utf8').slice(0, 2500) : '';
  return MEMORY_RULES + '\nMemory index (read details with memory_read):\n' + idx;
}

// Команды «запомни …» / «забудь …» обрабатывает само приложение — работает с любой моделью, даже без инструментов.
function parseMemoryCommand(text) {
  const t = String(text || '').trim();
  let m = /^(?:запомни|запиши в память|сохрани в память|remember)(?![а-яёa-z])\s*[:,\-—]?\s*(?:(?:что|that)\s+)?([\s\S]{3,})$/i.exec(t);
  if (m) { const content = m[1].trim().replace(/[.!]+$/, ''); return { type: 'save', content, title: content.split(/\s+/).slice(0, 6).join(' ').slice(0, 60) }; }
  m = /^(?:забудь|удали из памяти|forget)(?![а-яёa-z])\s*[:,\-—]?\s*(?:(?:что|про|that|about)\s+)?([\s\S]{2,})$/i.exec(t);
  if (m) return { type: 'forget', phrase: m[1].trim().replace(/[.!]+$/, '') };
  return null;
}

async function saveNote(dir, title, content) {
  if (!slug(title)) throw new Error('пустое название');
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(file(dir, title), `# ${title}\n\n${String(content).slice(0, 60000)}`, 'utf8');
  await rebuildIndex(dir);
}
async function deleteNote(dir, name) { const f = path.join(dir, slug(name) + '.md'); if (fs.existsSync(f)) { await fsp.rm(f); await rebuildIndex(dir); return true; } return false; }
async function clearAll(dir) { for (const n of listNotes(dir)) await fsp.rm(path.join(dir, n.name + '.md'), { force: true }); await fsp.rm(path.join(dir, 'MEMORY.md'), { force: true }); }

async function applyCommand(dir, cmd) {
  if (cmd.type === 'save') { await saveNote(dir, cmd.title, cmd.content); return `Запомнил: ${cmd.content}.`; }
  const q = cmd.phrase.toLowerCase(); const hit = listNotes(dir).filter((n) => (n.title + ' ' + n.content).toLowerCase().includes(q));
  if (!hit.length) return `В памяти нет ничего про «${cmd.phrase}».`;
  for (const n of hit) await deleteNote(dir, n.name);
  return `Забыл: ${hit.map((n) => n.title).join('; ')}.`;
}

function memoryTools(getDir) {
  const dir = async () => { const d = getDir(); await fsp.mkdir(d, { recursive: true }); return d; };
  return [
    { name: 'memory_save', category: 'general', danger: false, description: 'Save or update a persistent memory note (Markdown). Use for facts and preferences the user wants remembered across chats.',
      schema: { type: 'object', properties: { title: { type: 'string' }, content: { type: 'string' }, append: { type: 'boolean' } }, required: ['title', 'content'] }, summarize: (a) => String(a.title || ''),
      async run(a) {
        if (!slug(a.title)) return 'ERROR: empty title'; const d = await dir(); const f = file(d, a.title);
        const body = a.append && fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trimEnd() + '\n\n' + a.content : `# ${a.title}\n\n${a.content}`;
        await fsp.writeFile(f, body.slice(0, 60000), 'utf8'); await rebuildIndex(d); return `Saved memory note «${a.title}»`;
      } },
    { name: 'memory_read', category: 'general', danger: false, description: 'Read a memory note by title (see the index in the system prompt).',
      schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] }, summarize: (a) => String(a.name || ''),
      async run(a) { const f = file(await dir(), a.name); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').slice(0, 24000) : 'ERROR: no such memory note'; } },
    { name: 'memory_list', category: 'general', danger: false, description: 'List all memory notes.', schema: { type: 'object', properties: {} },
      async run() { const d = await dir(); const f = path.join(d, 'MEMORY.md'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '(memory is empty)'; } },
    { name: 'memory_search', category: 'general', danger: false, description: 'Search memory notes for a word or phrase.',
      schema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] }, summarize: (a) => String(a.query || ''),
      async run(a) {
        const d = await dir(); const q = String(a.query || '').toLowerCase(); const hits = [];
        for (const f of fs.readdirSync(d).filter((x) => x.endsWith('.md') && x !== 'MEMORY.md')) {
          const lines = fs.readFileSync(path.join(d, f), 'utf8').split('\n');
          lines.forEach((l, i) => { if (q && l.toLowerCase().includes(q) && hits.length < 30) hits.push(`${f}:${i + 1}: ${l.trim().slice(0, 160)}`); });
        }
        return hits.join('\n') || 'No matches.';
      } },
    { name: 'memory_delete', category: 'general', danger: true, description: 'Delete a memory note.',
      schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] }, summarize: (a) => String(a.name || ''), preview: (a) => `Удалить заметку памяти: ${a.name}`,
      async run(a) { const d = await dir(); const f = file(d, a.name); if (!fs.existsSync(f)) return 'ERROR: no such memory note'; await fsp.rm(f); await rebuildIndex(d); return 'Deleted'; } }
  ];
}

module.exports = { memoryTools, memoryPrompt, rebuildIndex, listNotes, parseMemoryCommand, saveNote, deleteNote, clearAll, applyCommand };
