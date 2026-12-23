'use strict';
// Skills: папка с файлом SKILL.md (формат, общий с Claude/Codex/OpenClaw).
// В подсказку попадает только имя и описание; полный текст агент загружает инструментом use_skill.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

function parseSkillMd(src) {
  const text = String(src).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
  const meta = {}; let body = text;
  if (m) {
    body = m[2];
    let key = null;
    for (const line of m[1].split('\n')) {
      const kv = /^([A-Za-z_-]+):\s*(.*)$/.exec(line);
      if (kv) { key = kv[1].toLowerCase(); meta[key] = kv[2].replace(/^["']|["']$/g, '').replace(/^[>|]-?$/, ''); }
      else if (key && /^\s+\S/.test(line)) meta[key] = (meta[key] + ' ' + line.trim()).trim();
    }
  }
  return { name: (meta.name || '').trim(), description: (meta.description || '').trim(), body: body.trim() };
}

function scanSkills(dirs) {
  const out = [];
  for (const base of dirs.filter(Boolean)) {
    let ents; try { ents = fs.readdirSync(base, { withFileTypes: true }); } catch { continue; }
    for (const e of ents) {
      if (!e.isDirectory()) continue;
      const dir = path.join(base, e.name); const file = path.join(dir, 'SKILL.md');
      try {
        if (!fs.existsSync(file)) continue;
        const p = parseSkillMd(fs.readFileSync(file, 'utf8'));
        out.push({ id: e.name, name: p.name || e.name, description: p.description || p.body.split('\n').find((l) => l.trim()) || '', dir, file });
      } catch { /* битый skill пропускаем */ }
    }
  }
  const seen = new Set();
  return out.filter((s) => (seen.has(s.id) ? false : seen.add(s.id)));
}

const safeJoin = (dir, rel) => { const full = path.resolve(dir, rel || ''); const r = path.relative(dir, full); return r.startsWith('..') || path.isAbsolute(r) ? null : full; };

function listFiles(dir, max = 60) {
  const out = []; const stack = [dir];
  while (stack.length && out.length < max) {
    const d = stack.pop(); let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of ents) { const f = path.join(d, e.name); if (e.isDirectory()) stack.push(f); else out.push(path.relative(dir, f).replace(/\\/g, '/')); if (out.length >= max) break; }
  }
  return out.sort();
}

// ---------- подбор навыка под задачу ----------
// Слова режем до 5 букв (грубый «стемминг» для русского и английского), название весит втрое больше описания.
const STOP = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'use', 'when', 'you', 'your', 'как', 'что', 'для', 'это', 'при', 'или', 'все', 'мне', 'нужно', 'надо', 'сделай', 'сделать', 'пожалуйста']);
const stem = (w) => (w.length > 5 ? w.slice(0, 5) : w);
const tokens = (t) => (String(t || '').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter((w) => !STOP.has(w)).map(stem);
function rankSkills(skills, query) {
  const q = [...new Set(tokens(query))]; if (!q.length || !skills.length) return [];
  const docs = skills.map((s) => ({ s, name: tokens(`${s.name} ${s.id}`), desc: tokens(s.description) }));
  const df = new Map(); for (const d of docs) for (const w of new Set([...d.name, ...d.desc])) df.set(w, (df.get(w) || 0) + 1);
  const idf = (w) => Math.log(1 + docs.length / (df.get(w) || 1));
  const low = String(query).toLowerCase();
  return docs.map((d) => {
    let score = 0;
    for (const w of q) { const tn = d.name.filter((x) => x === w).length, td = d.desc.filter((x) => x === w).length; score += idf(w) * (3 * Math.min(tn, 2) + Math.min(td, 3)); }
    if (low.includes(String(d.s.name).toLowerCase())) score += 10;     // навык назван в запросе прямо
    return { skill: d.s, score };
  }).filter((r) => r.score > 0).sort((a, b) => b.score - a.score);
}

// Навыков мало — показываем все; много — в запрос идут только самые подходящие, остальное ищется инструментом find_skills.
function skillsPrompt(skills, query = '', auto = false) {
  if (!skills.length) return '';
  if (auto) return `${skills.length} skills (reusable instruction sets) are installed but not loaded, to save tokens. For any non-trivial task, call find_skills first with short keywords (in English and in the user's language), then call use_skill only for a skill that really fits. Skip this for small talk and simple questions.`;
  const SHOW_ALL = 12, TOP = 5;
  const shown = skills.length <= SHOW_ALL ? skills : rankSkills(skills, query).slice(0, TOP).map((r) => r.skill);
  const lines = shown.map((s) => `- ${s.name}: ${String(s.description).slice(0, 220)}`);
  const rest = skills.length - shown.length;
  return 'Skills (reusable instruction sets). If the task matches one, call use_skill with its exact name FIRST and follow it.'
    + (lines.length ? '\n' + (skills.length > SHOW_ALL ? 'Best matches for this request:\n' : '') + lines.join('\n') : '')
    + (rest > 0 ? `\n${rest} more skills are installed but not listed. If none above fits, call find_skills with a short search phrase.` : '');
}

async function importSkill(srcDir, destBase) {
  const file = path.join(srcDir, 'SKILL.md');
  if (!fs.existsSync(file)) throw new Error('в папке нет файла SKILL.md');
  const p = parseSkillMd(fs.readFileSync(file, 'utf8'));
  const id = (path.basename(srcDir) || p.name || 'skill').replace(/[^\w.-]+/g, '-').slice(0, 60);
  const dest = path.join(destBase, id);
  if (fs.existsSync(dest)) throw new Error(`skill «${id}» уже установлен`);
  await fsp.mkdir(destBase, { recursive: true });
  await fsp.cp(srcDir, dest, { recursive: true });
  return { id, name: p.name || id };
}

async function createSkill(destBase, { name, description, body }) {
  const id = String(name || '').toLowerCase().replace(/[^a-z0-9а-яё]+/gi, '-').replace(/^-|-$/g, '').slice(0, 50);
  if (!id) throw new Error('укажите название');
  const dir = path.join(destBase, id);
  if (fs.existsSync(dir)) throw new Error('skill с таким названием уже есть');
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${String(description || '').replace(/\n/g, ' ')}\n---\n\n${body || '# ' + name + '\n\nОпишите, как агент должен выполнять эту задачу.'}\n`, 'utf8');
  return { id };
}

// ---- инструменты ----
function skillTools(getSkills, onUse = () => {}) {
  const find = (n) => { const q = String(n || '').toLowerCase(); return getSkills().find((s) => s.name.toLowerCase() === q || s.id.toLowerCase() === q) || getSkills().find((s) => s.name.toLowerCase().includes(q)); };
  return [
    {
      name: 'find_skills', category: 'general', danger: false, description: 'Search installed skills by a short phrase (task, tool or topic). Returns the best matches with descriptions; then call use_skill with the exact name.',
      schema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] }, summarize: (a) => String(a.query || ''),
      async run(a) {
        const all = getSkills(), r = rankSkills(all, a.query).slice(0, 8);
        if (!r.length) return `No skill matches "${a.query}". Installed skills (${all.length}): ${all.slice(0, 40).map((x) => x.name).join(', ')}`;
        return r.map((x) => `- ${x.skill.name}: ${String(x.skill.description).slice(0, 200)}`).join('\n');
      }
    },
    {
      name: 'use_skill', category: 'general', danger: false, description: 'Load a skill\'s full instructions by name (see "Available skills" in the system prompt). Returns SKILL.md and the list of bundled files.',
      schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] }, summarize: (a) => String(a.name || ''),
      async run(a) {
        const s = find(a.name); if (!s) return `ERROR: skill '${a.name}' not found. Available: ${getSkills().map((x) => x.name).join(', ') || '(none)'}`;
        try { onUse(s); } catch { /* статистика не критична */ }
        const p = parseSkillMd(await fsp.readFile(s.file, 'utf8'));
        const files = listFiles(s.dir).filter((f) => f !== 'SKILL.md');
        return `# Skill: ${s.name}\nBase directory: ${s.dir}\n${files.length ? 'Bundled files (read with read_skill_file, run scripts with run_command):\n' + files.map((f) => '- ' + f).join('\n') + '\n' : ''}\n${p.body.slice(0, 24000)}`;
      }
    },
    {
      name: 'read_skill_file', category: 'general', danger: false, description: 'Read a text file bundled with a skill (reference, template, script).',
      schema: { type: 'object', properties: { skill: { type: 'string' }, path: { type: 'string' } }, required: ['skill', 'path'] }, summarize: (a) => `${a.skill}/${a.path}`,
      async run(a) {
        const s = find(a.skill); if (!s) return `ERROR: skill '${a.skill}' not found`;
        const f = safeJoin(s.dir, a.path); if (!f || !fs.existsSync(f) || !fs.statSync(f).isFile()) return 'ERROR: file not found inside the skill';
        if (fs.statSync(f).size > 400000) return 'ERROR: file is too large';
        return (await fsp.readFile(f, 'utf8')).slice(0, 24000);
      }
    }
  ];
}

module.exports = { rankSkills, parseSkillMd, scanSkills, skillsPrompt, importSkill, createSkill, skillTools, listFiles };
