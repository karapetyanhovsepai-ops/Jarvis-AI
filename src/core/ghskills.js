'use strict';
// Поиск и загрузка навыков (папок с SKILL.md) с GitHub: ссылка на профиль, репозиторий или папку.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

function parseUrl(input) {
  let s = String(input || '').trim().replace(/\.git$/, '');
  if (/^[\w.-]+(\/[\w.-]+)?$/.test(s)) s = 'https://github.com/' + s;
  let u; try { u = new URL(s); } catch { throw new Error('Не похоже на ссылку GitHub'); }
  if (!/^(www\.)?github\.com$/.test(u.hostname)) throw new Error('Нужна ссылка на github.com');
  const [owner, repo, kind, ref, ...rest] = u.pathname.split('/').filter(Boolean);
  if (!owner) throw new Error('В ссылке нет профиля');
  return { owner, repo: repo || '', ref: kind === 'tree' ? ref : '', sub: kind === 'tree' ? rest.join('/') : '' };
}

async function gh(url, f) {
  const r = await f(url, { headers: { 'User-Agent': 'Jarvis', Accept: 'application/vnd.github+json' } });
  if (r.status === 403 || r.status === 429) throw new Error('Лимит GitHub API исчерпан, попробуйте через час');
  if (r.status === 404) throw new Error('Не найдено на GitHub (приватный или неверная ссылка)');
  if (!r.ok) throw new Error('GitHub: ошибка ' + r.status);
  return r.json();
}

async function skillsInRepo(owner, repo, ref, sub, f) {
  if (!ref) ref = (await gh(`https://api.github.com/repos/${owner}/${repo}`, f)).default_branch;
  const t = await gh(`https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`, f);
  const out = [];
  for (const e of t.tree || []) {
    if (e.type !== 'blob' || !/(^|\/)SKILL\.md$/.test(e.path)) continue;
    const dir = e.path.replace(/\/?SKILL\.md$/, '');
    if (sub && dir !== sub && !dir.startsWith(sub + '/')) continue;
    out.push({ owner, repo, ref, dir, name: dir ? dir.split('/').pop() : repo, tree: t.tree });
  }
  return out;
}

async function releaseZips(owner, repo, f) {
  let rel; try { rel = await gh(`https://api.github.com/repos/${owner}/${repo}/releases/latest`, f); } catch (e) { if (/Лимит/.test(e.message)) throw e; return []; }
  const zips = (rel.assets || []).filter((a) => /\.zip$/i.test(a.name) && a.size < 50e6);
  return zips.map((a) => ({ kind: 'zip', owner, repo, name: a.name.replace(/\.zip$/i, ''), zipUrl: a.browser_download_url }));
}

async function find(input, f = fetch) {
  const { owner, repo, ref, sub } = parseUrl(input);
  let found = [];
  if (repo) {
    found = await skillsInRepo(owner, repo, ref, sub, f);
    if (!found.length && !ref) found = await releaseZips(owner, repo, f);   // нет в файлах — смотрим ZIP в последнем релизе
  }
  else {
    const repos = await gh(`https://api.github.com/users/${owner}/repos?per_page=100&sort=pushed`, f);
    const hit = repos.filter((r) => !r.fork && /skill/i.test(`${r.name} ${r.description || ''} ${(r.topics || []).join(' ')}`));
    for (const r of (hit.length ? hit : repos.filter((x) => !x.fork)).slice(0, 10)) {
      try { found.push(...await skillsInRepo(owner, r.name, r.default_branch, '', f)); } catch (e) { if (/Лимит/.test(e.message)) throw e; }
    }
  }
  return found.slice(0, 60);
}

// Скачивает файлы навыка в tmp/<имя>/ и возвращает эту папку (дальше — skillsLib.importSkill).
async function downloadZip(item, tmpBase, f = fetch) {      // -> массив папок со SKILL.md
  const r = await f(item.zipUrl, { headers: { 'User-Agent': 'Jarvis' } });
  if (!r.ok) throw new Error('не скачался архив');
  return require('./zipskills').extractSkills(Buffer.from(await r.arrayBuffer()), tmpBase, item.name);
}

async function download(item, tmpBase, f = fetch) {
  const pre = item.dir ? item.dir + '/' : '';
  const files = item.tree.filter((e) => e.type === 'blob' && e.path.startsWith(pre) && (e.size || 0) < 2e6).slice(0, 200);
  if (!files.some((e) => e.path === pre + 'SKILL.md')) throw new Error('нет SKILL.md');
  const dest = path.join(tmpBase, item.name.replace(/[^\w.-]+/g, '-'));
  await fsp.rm(dest, { recursive: true, force: true });
  for (const e of files) {
    const rel = e.path.slice(pre.length);
    const r = await f(`https://raw.githubusercontent.com/${item.owner}/${item.repo}/${encodeURIComponent(item.ref)}/${e.path.split('/').map(encodeURIComponent).join('/')}`);
    if (!r.ok) throw new Error('не скачался файл ' + rel);
    const file = path.join(dest, rel);
    if (path.relative(dest, file).startsWith('..')) continue;
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, Buffer.from(await r.arrayBuffer()));
  }
  return dest;
}
module.exports = { parseUrl, find, download, downloadZip };
