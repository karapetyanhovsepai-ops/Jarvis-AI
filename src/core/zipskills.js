'use strict';
// ZIP с навыками: распаковывает безопасно и находит все папки с SKILL.md (в корне или глубже).
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const AdmZip = require('adm-zip');

async function extractSkills(zipBuf, tmpBase, label = 'skill') {
  const zip = new AdmZip(zipBuf), entries = zip.getEntries();
  if (entries.length > 2000) throw new Error('В архиве слишком много файлов');
  let total = 0; for (const e of entries) total += e.header.size; if (total > 100e6) throw new Error('Архив слишком большой после распаковки');
  const root = path.join(tmpBase, 'zip-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6));
  await fsp.mkdir(root, { recursive: true });
  for (const e of entries) {
    if (e.isDirectory) continue;
    const dest = path.join(root, e.entryName);
    if (path.relative(root, dest).startsWith('..') || path.isAbsolute(path.relative(root, dest))) continue;   // защита от ../
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.writeFile(dest, e.getData());
  }
  const dirs = [];
  (function walk(d, depth) {
    if (depth > 6) return;
    if (fs.existsSync(path.join(d, 'SKILL.md'))) { dirs.push(d); return; }
    for (const x of fs.readdirSync(d, { withFileTypes: true })) if (x.isDirectory()) walk(path.join(d, x.name), depth + 1);
  })(root, 0);
  if (!dirs.length) throw new Error('В архиве нет SKILL.md');
  // Если SKILL.md лежит в самом корне архива, папка называется как архив/репозиторий
  return dirs.map((d) => {
    if (d !== root) return d;
    const named = path.join(tmpBase, String(label).replace(/[^\w.-]+/g, '-') || 'skill');
    fs.rmSync(named, { recursive: true, force: true }); fs.renameSync(root, named); return named;
  });
}
module.exports = { extractSkills };
