// Агент редактирует само приложение; каждое изменение пишется в историю и откатывается
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..');
let dir;
const init = (userData) => { dir = path.join(userData, 'app-history'); fs.mkdirSync(dir, { recursive: true }); };
const full = (f) => {
  const p = path.resolve(ROOT, String(f));
  if (!p.startsWith(ROOT + path.sep)) throw new Error('Path is outside the app');
  return p;
};
const list = () => fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort();
function write(file, content) {
  const p = full(file), before = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null, id = String(Date.now());
  fs.writeFileSync(path.join(dir, id + '.json'), JSON.stringify({ file, before }));
  fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content);
  return id;
}
function replace(file, old, next) {
  const parts = fs.readFileSync(full(file), 'utf8').split(old);
  if (!old || parts.length !== 2) throw new Error('old_text must occur exactly once');
  return write(file, parts.join(next));
}
function undo() {
  const last = list().pop(); if (!last) return null;
  const h = JSON.parse(fs.readFileSync(path.join(dir, last), 'utf8')), p = full(h.file);
  if (h.before === null) fs.rmSync(p, { force: true }); else fs.writeFileSync(p, h.before);
  fs.rmSync(path.join(dir, last));
  return h.file;
}
module.exports = { init, write, replace, undo, list };
const entries = () => list().reverse().map((n) => {
  const h = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'));
  return { id: n, file: h.file, time: Number(n.slice(0, -5)), created: h.before === null };
});
function undoTo(id) {   // откатывает выбранное изменение и всё, что было после него
  if (!list().includes(id)) return 0;
  let n = 0, last;
  do { last = list().pop(); undo(); n++; } while (last !== id);
  return n;
}
Object.assign(module.exports, { entries, undoTo });
