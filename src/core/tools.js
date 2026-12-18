'use strict';
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const IS_WIN = process.platform === 'win32';
const SKIP_DIRS = new Set(['.git', 'node_modules', 'bin', 'obj', '.vs', '.idea', '__pycache__', '.venv', 'dist']);
const clip = (s, n) => (s.length <= n ? s : s.slice(0, n) + `\n… (+${s.length - n} симв.)`);
const oneLine = (s, n = 90) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };

function workspaceRoot(settings) {
  const w = settings.workspace;
  return path.resolve(w && fs.existsSync(w) ? w : os.homedir());
}

// Путь внутри рабочей папки или null.
// Папки самого приложения (настройки с ключами, чаты, логи) агенту недоступны никогда.
const protectedDirs = [];
function protect(dir) { if (dir) protectedDirs.push(path.resolve(dir)); }
const isProtected = (full) => protectedDirs.some((d) => { const r = path.relative(d, full); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); });

function resolveIn(settings, p) {
  if (!p || typeof p !== 'string') return null;
  const root = workspaceRoot(settings);
  const full = path.resolve(root, p);
  if (isProtected(full)) return null;
  if (settings.fsScope === 'anywhere') return full;       // пользователь явно разрешил работу вне рабочей папки
  const rel = path.relative(root, full);
  if (rel === '') return full;
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return full;
}

function looksBinary(file) {
  try {
    const fd = fs.openSync(file, 'r'); const buf = Buffer.alloc(4096);
    const n = fs.readSync(fd, buf, 0, 4096, 0); fs.closeSync(fd);
    for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  } catch { /* ignore */ }
  return false;
}

function run(cmd, args, { cwd, timeoutMs = 120000, signal, input } = {}) {
  return new Promise((resolve) => {
    let child;
    try { child = spawn(cmd, args, { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }); }
    catch (e) { return resolve({ code: -1, out: '', err: e.message, timedOut: false }); }
    let out = '', err = '', done = false, timedOut = false;
    const kill = () => {
      try { if (IS_WIN) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }); else child.kill('SIGKILL'); } catch { /* ignore */ }
    };
    const timer = setTimeout(() => { timedOut = true; kill(); }, timeoutMs);
    const onAbort = () => kill();
    signal?.addEventListener('abort', onAbort);
    child.stdout.on('data', (d) => { if (out.length < 200000) out += d.toString('utf8'); });
    child.stderr.on('data', (d) => { if (err.length < 100000) err += d.toString('utf8'); });
    const finish = (code) => {
      if (done) return; done = true;
      clearTimeout(timer); signal?.removeEventListener('abort', onAbort);
      resolve({ code, out, err, timedOut, aborted: !!signal?.aborted });
    };
    child.on('error', (e) => { err += e.message; finish(-1); });
    child.on('close', (code) => finish(code));
    try { if (input) child.stdin.write(input); child.stdin.end(); } catch { /* ignore */ }
  });
}

const ps = (script, opts) => {
  const enc = Buffer.from('[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $ProgressPreference="SilentlyContinue"; ' + script, 'utf16le').toString('base64');
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', enc], opts);
};

function createTools({ getSettings, openExternal, screenshot, trash, extra = [], onAct = null }) {
  const S = getSettings;
  const act = (ctx, ev) => { try { onAct && onAct({ chatId: ctx && ctx.chatId, ...ev }); } catch { /* оверлей не критичен */ } };   // для «курсоров агентов» на экране
  const state = { lastShot: null };
  const T = [];
  const add = (t) => T.push({ category: 'general', danger: false, summarize: (a) => oneLine(a.path || a.command || a.url || a.query || a.pattern || ''), preview: (a) => JSON.stringify(a, null, 2), ...t });

  add({
    name: 'list_dir', category: 'files', description: 'List files and folders at a path inside the workspace ("." = workspace root).',
    schema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    async run(a) {
      const p = resolveIn(S(), a.path || '.');
      if (!p || !fs.existsSync(p) || !fs.statSync(p).isDirectory()) return 'ERROR: path is outside the workspace or is not a directory';
      const ents = (await fsp.readdir(p, { withFileTypes: true })).sort((x, y) => (y.isDirectory() - x.isDirectory()) || x.name.localeCompare(y.name));
      const lines = ents.slice(0, 300).map((e) => e.isDirectory() ? `[D] ${e.name}` : `    ${e.name}  (${fs.statSync(path.join(p, e.name)).size} bytes)`);
      if (ents.length > 300) lines.push('… (list truncated)');
      return lines.join('\n') || '(empty)';
    }
  });

  add({
    name: 'read_file', category: 'files', description: 'Read a text file in the workspace. Optional start_line (1-based) and line_count.',
    schema: { type: 'object', properties: { path: { type: 'string' }, start_line: { type: 'integer' }, line_count: { type: 'integer' } }, required: ['path'] },
    async run(a) {
      const p = resolveIn(S(), a.path);
      if (!p || !fs.existsSync(p) || !fs.statSync(p).isFile()) return 'ERROR: path is outside the workspace or is not a file';
      if (fs.statSync(p).size > 3_000_000) return 'ERROR: file is larger than 3 MB';
      if (looksBinary(p)) return 'ERROR: binary file';
      const lines = (await fsp.readFile(p, 'utf8')).split(/\r?\n/);
      const start = Math.max(0, (a.start_line || 1) - 1);
      const end = Math.min(lines.length, start + Math.max(1, a.line_count || lines.length));
      let out = '';
      for (let i = start; i < end; i++) {
        out += `${String(i + 1).padStart(6)}: ${lines[i]}\n`;
        if (out.length > 40000) return out + '… (output truncated, use start_line)';
      }
      if (end < lines.length) out += `… (${lines.length - end} more lines)\n`;
      return out || '(empty file)';
    }
  });

  add({
    name: 'write_file', category: 'files', danger: true, description: 'Create or overwrite a file in the workspace.',
    schema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
    summarize: (a) => oneLine(a.path),
    preview(a) {
      const p = resolveIn(S(), a.path);
      return `${p && fs.existsSync(p) ? 'Перезаписать файл' : 'Создать файл'}: ${a.path}\n${(a.content || '').length} симв.\n\n${clip(a.content || '', 2500)}`;
    },
    async run(a) {
      const p = resolveIn(S(), a.path);
      if (!p) return 'ERROR: path is outside the workspace';
      await fsp.mkdir(path.dirname(p), { recursive: true });
      await fsp.writeFile(p, a.content ?? '', 'utf8');
      return `Wrote ${Buffer.byteLength(a.content ?? '')} bytes to ${path.relative(workspaceRoot(S()), p)}`;
    }
  });

  add({
    name: 'edit_file', category: 'files', danger: true, description: 'Replace one exact, unique piece of text in a file in the workspace.',
    schema: { type: 'object', properties: { path: { type: 'string' }, old_text: { type: 'string' }, new_text: { type: 'string' } }, required: ['path', 'old_text', 'new_text'] },
    summarize: (a) => oneLine(a.path),
    preview: (a) => `Изменить файл: ${a.path}\n\n— было —\n${clip(a.old_text || '', 1200)}\n\n— станет —\n${clip(a.new_text || '', 1200)}`,
    async run(a) {
      const p = resolveIn(S(), a.path);
      if (!p || !fs.existsSync(p)) return 'ERROR: path is outside the workspace or does not exist';
      let text = await fsp.readFile(p, 'utf8');
      let o = a.old_text ?? '', n = a.new_text ?? '';
      if (!o) return 'ERROR: old_text is empty';
      if (!text.includes(o) && text.includes('\r\n')) { o = o.replace(/\r?\n/g, '\r\n'); n = n.replace(/\r?\n/g, '\r\n'); }
      const i = text.indexOf(o);
      if (i < 0) return 'ERROR: old_text not found';
      if (text.indexOf(o, i + 1) >= 0) return 'ERROR: old_text is not unique, add more context';
      text = text.slice(0, i) + n + text.slice(i + o.length);
      await fsp.writeFile(p, text, 'utf8');
      return `Edited ${path.relative(workspaceRoot(S()), p)}`;
    }
  });

  add({
    name: 'search_files', category: 'files', description: 'Search file contents in the workspace for a regex or substring (case-insensitive). Skips .git, node_modules, bin, obj.',
    schema: { type: 'object', properties: { pattern: { type: 'string' }, glob: { type: 'string', description: 'File name filter like *.js' } }, required: ['pattern'] },
    async run(a, ctx) {
      if (!a.pattern) return 'ERROR: empty pattern';
      let rx; try { rx = new RegExp(a.pattern, 'i'); } catch { rx = new RegExp(a.pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); }
      const g = a.glob ? new RegExp('^' + a.glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i') : null;
      const root = workspaceRoot(S()); const out = []; const stack = [root];
      while (stack.length && out.length < 60) {
        if (ctx.signal?.aborted) throw new Error('aborted');
        const dir = stack.pop();
        let ents; try { ents = await fsp.readdir(dir, { withFileTypes: true }); } catch { continue; }
        for (const e of ents) {
          const full = path.join(dir, e.name);
          if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) stack.push(full); continue; }
          if (g && !g.test(e.name)) continue;
          try {
            if (fs.statSync(full).size > 2_000_000 || looksBinary(full)) continue;
            const lines = (await fsp.readFile(full, 'utf8')).split(/\r?\n/);
            for (let i = 0; i < lines.length && out.length < 60; i++)
              if (rx.test(lines[i])) out.push(`${path.relative(root, full)}:${i + 1}: ${clip(lines[i].trim(), 200)}`);
          } catch { /* ignore */ }
        }
      }
      return out.length ? out.join('\n') + (out.length >= 60 ? '\n… (лимит 60 совпадений)' : '') : 'No matches.';
    }
  });

  add({
    name: 'run_command', category: 'shell', danger: true,
    description: IS_WIN ? 'Run a PowerShell command in the workspace folder. Returns exit code, stdout, stderr.' : 'Run a shell command in the workspace folder. Returns exit code, stdout, stderr.',
    schema: { type: 'object', properties: { command: { type: 'string' }, timeout_sec: { type: 'integer', description: '5-600, default 120' } }, required: ['command'] },
    summarize: (a) => oneLine(a.command, 100),
    preview: (a) => `${IS_WIN ? 'PowerShell' : 'sh'} в папке:\n${workspaceRoot(S())}\n\n${a.command}`,
    async run(a, ctx) {
      if (!a.command || !String(a.command).trim()) return 'ERROR: empty command';
      const timeout = Math.min(600, Math.max(5, a.timeout_sec || S().commandTimeoutSec || 120)) * 1000;
      const cwd = workspaceRoot(S());
      const r = IS_WIN ? await ps(a.command, { cwd, timeoutMs: timeout, signal: ctx.signal })
        : await run('/bin/sh', ['-c', a.command], { cwd, timeoutMs: timeout, signal: ctx.signal });
      if (r.aborted) throw new Error('aborted');
      if (r.timedOut) return `TIMEOUT after ${timeout / 1000}s (process killed)`;
      let s = `exit code: ${r.code}\n`;
      if (r.out.trim()) s += `--- stdout ---\n${r.out.trimEnd()}\n`;
      if (r.err.trim()) s += `--- stderr ---\n${r.err.trimEnd()}\n`;
      return clip(s, 12000);
    }
  });

  const git = async (args, ctx) => {
    const r = await run('git', args, { cwd: workspaceRoot(S()), signal: ctx.signal, timeoutMs: 60000 });
    if (r.aborted) throw new Error('aborted');
    const s = (r.out + (r.err ? '\n' + r.err : '')).trim() || '(no output)';
    return (r.code !== 0 ? `ERROR (exit ${r.code}): ` : '') + clip(s, 8000);
  };
  add({ name: 'git_status', category: 'git', description: 'Show git status and branch of the workspace repository.', schema: { type: 'object', properties: {} }, run: (a, c) => git(['status', '--short', '--branch'], c) });
  add({
    name: 'git_diff', category: 'git', description: 'Show uncommitted changes (git diff HEAD), optionally for one file.',
    schema: { type: 'object', properties: { path: { type: 'string' } } },
    async run(a, c) {
      const extra = a.path ? ['--', a.path] : [];
      const r = await git(['diff', 'HEAD', ...extra], c);
      return r.startsWith('ERROR') && /HEAD/.test(r) ? git(['diff', ...extra], c) : r;
    }
  });
  add({
    name: 'git_commit', category: 'git', danger: true, description: 'Stage all changes (git add -A) and commit with a message.',
    schema: { type: 'object', properties: { message: { type: 'string' } }, required: ['message'] },
    summarize: (a) => oneLine(a.message), preview: (a) => `git add -A\ngit commit -m "${a.message}"`,
    async run(a, c) {
      if (!a.message || !a.message.trim()) return 'ERROR: empty commit message';
      const add_ = await git(['add', '-A'], c); if (add_.startsWith('ERROR')) return add_;
      return git(['commit', '-m', a.message], c);
    }
  });
  add({ name: 'git_push', category: 'git', danger: true, description: 'Push commits of the current branch to the remote.', schema: { type: 'object', properties: {} }, preview: () => 'git push', run: (a, c) => git(['push'], c) });

  add({
    name: 'web_fetch', category: 'web', description: 'Download a web page and return its text (HTML stripped, truncated).',
    schema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
    async run(a, ctx) {
      let url = String(a.url || '').trim(); if (!url.includes('://')) url = 'https://' + url;
      if (!/^https?:\/\//i.test(url)) return 'ERROR: only http/https URLs are supported';
      const res = await fetch(url, { signal: ctx.signal, headers: { 'user-agent': 'Mozilla/5.0 Jarvis/1.0' } });
      if (!res.ok) return `ERROR: HTTP ${res.status}`;
      return htmlToText(await res.text(), 12000);
    }
  });

  add({
    name: 'web_search', category: 'web', description: 'Search the web (DuckDuckGo) and return titles, URLs and snippets.',
    schema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
    async run(a, ctx) {
      if (!a.query) return 'ERROR: empty query';
      const res = await fetch('https://html.duckduckgo.com/html/?q=' + encodeURIComponent(a.query), { signal: ctx.signal, headers: { 'user-agent': 'Mozilla/5.0 Jarvis/1.0' } });
      if (!res.ok) return `ERROR: HTTP ${res.status}`;
      const html = await res.text(); const out = [];
      const re = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:class="result__snippet"[^>]*>([\s\S]*?)<\/a>)?/g;
      let m;
      while ((m = re.exec(html)) && out.length < 8) {
        let u = m[1]; const q = /[?&]uddg=([^&]+)/.exec(u); if (q) u = decodeURIComponent(q[1]);
        out.push(`${out.length + 1}. ${htmlToText(m[2], 200)}\n   ${u}\n   ${htmlToText(m[3] || '', 300)}`);
      }
      return out.length ? out.join('\n') : 'No results (или поисковик заблокировал запрос).';
    }
  });

  add({
    name: 'open_url', category: 'web', description: 'Open an http/https URL in the default browser.',
    schema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
    async run(a) {
      let url = String(a.url || '').trim(); if (!url.includes('://')) url = 'https://' + url;
      if (!/^https?:\/\//i.test(url)) return 'ERROR: only http/https URLs are supported';
      await openExternal(url); return 'Opened ' + url;
    }
  });

  // ---- управление ПК (Windows) ----
  const winOnly = () => (IS_WIN ? null : 'ERROR: GUI control is implemented for Windows only');
  const scalePt = (a) => {
    const s = state.lastShot;
    return s ? { x: Math.round(a.x * s.realWidth / s.width), y: Math.round(a.y * s.realHeight / s.height) } : { x: Math.round(a.x), y: Math.round(a.y) };
  };

  add({
    name: 'screenshot', category: 'gui', danger: true,
    description: 'Take a screenshot of the primary screen (only for models that can see images; slow, use as a last resort after open_app / ui_list / key_press). click_at coordinates are in this image\'s pixel space.',
    schema: { type: 'object', properties: {} },
    preview: () => 'Сделать снимок экрана и отправить его модели. На снимке могут быть личные данные.',
    async run(a, ctx) {
      if (!screenshot) return 'ERROR: screenshots are not available';
      state.shots = (state.shots || 0) + 1;
      if (state.shots > (ctx?.maxScreenshots ?? 8)) return 'ERROR: screenshot limit for this task reached. Use ui_list / ui_click / key_press instead.';
      act(ctx, { kind: 'look' });
      const s = await screenshot();
      state.lastShot = s;
      return { text: `Screenshot ${s.width}x${s.height}px (real screen ${s.realWidth}x${s.realHeight}). Coordinates for click_at are in this image's space.`, images: [{ mime: s.mime || 'image/png', b64: s.b64 }] };
    }
  });

  add({
    name: 'click_at', category: 'gui', danger: true, description: 'Click at (x, y) in the coordinates of the last screenshot. button: left|right; double: true for double click.',
    schema: { type: 'object', properties: { x: { type: 'integer' }, y: { type: 'integer' }, button: { type: 'string', enum: ['left', 'right'] }, double: { type: 'boolean' } }, required: ['x', 'y'] },
    summarize: (a) => `(${a.x}, ${a.y})${a.button === 'right' ? ' правая' : ''}${a.double ? ' двойной' : ''}`,
    preview: (a) => `Клик мышью в точке (${a.x}, ${a.y})${a.button === 'right' ? ', правая кнопка' : ''}${a.double ? ', двойной' : ''}`,
    async run(a, ctx) {
      const e = winOnly(); if (e) return e;
      const { x, y } = scalePt(a); act(ctx, { kind: 'click', x, y, double: !!a.double, right: a.button === 'right' });
      const down = a.button === 'right' ? '0x08' : '0x02', up = a.button === 'right' ? '0x10' : '0x04';
      const n = a.double ? 2 : 1;
      const script = `Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y); [DllImport("user32.dll")] public static extern void mouse_event(uint f,uint dx,uint dy,uint d,UIntPtr e);' -Name W -Namespace M; [M.W]::SetCursorPos(${x},${y}); Start-Sleep -Milliseconds 60; 1..${n} | % { [M.W]::mouse_event(${down},0,0,0,[UIntPtr]::Zero); [M.W]::mouse_event(${up},0,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 80 }`;
      const r = await ps(script, { signal: ctx.signal, timeoutMs: 20000 });
      return r.code === 0 ? `Clicked (${x},${y})` : `ERROR: ${r.err || r.out}`;
    }
  });

  add({
    name: 'type_text', category: 'gui', danger: true, description: 'Type text into the focused window.',
    schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    summarize: (a) => oneLine(a.text), preview: (a) => 'Ввести текст в активное окно:\n\n' + a.text,
    async run(a, ctx) {
      const e = winOnly(); if (e) return e;
      act(ctx, { kind: 'type', text: String(a.text ?? '') });
      const b64 = Buffer.from(String(a.text ?? ''), 'utf8').toString('base64');
      const script = `Add-Type -AssemblyName System.Windows.Forms; $t=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}')); [System.Windows.Forms.Clipboard]::SetText($t); [System.Windows.Forms.SendKeys]::SendWait('^v')`;
      const r = await ps(script, { signal: ctx.signal, timeoutMs: 20000 });
      return r.code === 0 ? `Typed ${String(a.text).length} chars` : `ERROR: ${r.err || r.out}`;
    }
  });

  add({
    name: 'key_press', category: 'gui', danger: true,
    description: 'Press a key or shortcut in the focused window, e.g. "enter", "ctrl+c", "alt+tab", "win+r", "f5".',
    schema: { type: 'object', properties: { keys: { type: 'string' } }, required: ['keys'] },
    summarize: (a) => oneLine(a.keys), preview: (a) => 'Нажать: ' + a.keys,
    async run(a, ctx) {
      const e = winOnly(); if (e) return e;
      const send = toSendKeys(String(a.keys || ''));
      if (!send) return 'ERROR: unsupported key combination';
      const script = `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('${send.replace(/'/g, "''")}')`;
      const r = await ps(script, { signal: ctx.signal, timeoutMs: 20000 });
      return r.code === 0 ? `Pressed ${a.keys}` : `ERROR: ${r.err || r.out}`;
    }
  });

  add({
    name: 'list_windows', category: 'gui', description: 'List visible windows (process name and title).',
    schema: { type: 'object', properties: {} },
    async run(a, ctx) {
      const e = winOnly(); if (e) return e;
      const r = await ps('Get-Process | Where-Object { $_.MainWindowTitle } | ForEach-Object { "$($_.ProcessName)`t$($_.MainWindowTitle)" }', { signal: ctx.signal, timeoutMs: 20000 });
      return r.out.trim() || '(no windows)';
    }
  });

  add({
    name: 'focus_window', category: 'gui', danger: true, description: 'Bring the window whose title contains the given text to the foreground.',
    schema: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] },
    summarize: (a) => oneLine(a.title), preview: (a) => 'Переключиться на окно: ' + a.title,
    async run(a, ctx) {
      const e = winOnly(); if (e) return e;
      const t = String(a.title || '').replace(/'/g, "''");
      const r = await ps(`Add-Type -AssemblyName Microsoft.VisualBasic; try { [Microsoft.VisualBasic.Interaction]::AppActivate('${t}'); 'ok' } catch { 'ERROR: window not found' }`, { signal: ctx.signal, timeoutMs: 20000 });
      return r.out.trim() || r.err;
    }
  });

  // ---- управление ПК без зрения: запуск программ и UI Automation (дерево элементов окна) ----
  const b64json = (o) => Buffer.from(JSON.stringify(o), 'utf8').toString('base64');
  const withArgs = (o, body) => `$p = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64json(o)}')) | ConvertFrom-Json\n${body}`;

  add({
    name: 'open_app', category: 'gui', danger: true,
    description: 'Launch an installed Windows application by its name (e.g. "Opera GX", "Telegram", "Notepad", "Chrome"). Searches Start Menu shortcuts, Store apps, registered app paths, PATH and common install folders. Use this instead of screenshots to open programs.',
    schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
    summarize: (a) => oneLine(a.name), preview: (a) => 'Запустить программу: ' + a.name,
    async run(a, ctx) {
      const e = winOnly(); if (e) return e;
      if (!String(a.name || '').trim()) return 'ERROR: empty name';
      const script = withArgs({ q: String(a.name).trim() }, `
$words = @($p.q -split '\\s+' | Where-Object { $_ })
function Match-All($n) { foreach ($w in $words) { if ($n -notlike "*$w*") { return $false } }; return $true }
$dirs = @("$env:ProgramData\\Microsoft\\Windows\\Start Menu\\Programs", "$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs")
$lnk = Get-ChildItem $dirs -Recurse -Filter *.lnk -ErrorAction SilentlyContinue | Where-Object { (Match-All $_.BaseName) -and $_.BaseName -notmatch 'Uninstall|Удалить' } | Sort-Object { $_.BaseName.Length } | Select-Object -First 1
if ($lnk) { Start-Process $lnk.FullName; "Started: $($lnk.BaseName) (shortcut). Use list_windows to confirm the window appeared."; exit }
$app = Get-StartApps -ErrorAction SilentlyContinue | Where-Object { Match-All $_.Name } | Select-Object -First 1
if ($app) { Start-Process "shell:AppsFolder\\$($app.AppID)"; "Started: $($app.Name) (Store/Start app). Use list_windows to confirm."; exit }
foreach ($root in 'HKLM:','HKCU:') {
  $k = Get-ChildItem "$root\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths" -ErrorAction SilentlyContinue | Where-Object { Match-All $_.PSChildName } | Select-Object -First 1
  if ($k) { $exe = (Get-ItemProperty $k.PSPath).'(default)'; if ($exe -and (Test-Path $exe)) { Start-Process $exe; "Started: $exe"; exit } }
}
$cmd = Get-Command ($p.q -replace '\\s+','') -ErrorAction SilentlyContinue | Select-Object -First 1
if ($cmd -and $cmd.Source) { Start-Process $cmd.Source; "Started: $($cmd.Source)"; exit }
$bases = @("$env:LOCALAPPDATA\\Programs", $env:ProgramFiles, \${env:ProgramFiles(x86)}, $env:LOCALAPPDATA)
foreach ($b in $bases) {
  if (-not $b -or -not (Test-Path $b)) { continue }
  $d = Get-ChildItem $b -Directory -ErrorAction SilentlyContinue | Where-Object { Match-All $_.Name } | Select-Object -First 1
  if ($d) {
    $exe = Get-ChildItem $d.FullName -Filter *.exe -Recurse -Depth 2 -ErrorAction SilentlyContinue | Where-Object { $_.Name -notmatch 'unins|update|crash|helper|setup|installer' } | Sort-Object { $_.FullName.Length } | Select-Object -First 1
    if ($exe) { Start-Process $exe.FullName; "Started: $($exe.FullName)"; exit }
  }
}
"ERROR: application '$($p.q)' not found. Try run_command with Get-StartApps to list installed apps."`);
      const r = await ps(script, { signal: ctx.signal, timeoutMs: 45000 });
      return (r.out.trim() || r.err.trim() || 'ERROR: no output');
    }
  });

  add({
    name: 'close_app', category: 'gui', danger: true,
    description: 'Close a running Windows application by name (e.g. "Opera GX", "Notepad"): asks its windows to close politely. Set force=true only if it does not close.',
    schema: { type: 'object', properties: { name: { type: 'string' }, force: { type: 'boolean' } }, required: ['name'] },
    summarize: (a) => oneLine(a.name + (a.force ? ' (принудительно)' : '')),
    preview: (a) => `Закрыть программу: ${a.name}${a.force ? ' — ПРИНУДИТЕЛЬНО (несохранённые данные будут потеряны)' : '\nБудет отправлен запрос на закрытие окон; программа может спросить о сохранении.'}`,
    async run(a, ctx) {
      const e = winOnly(); if (e) return e;
      if (!String(a.name || '').trim()) return 'ERROR: empty name';
      const script = withArgs({ q: String(a.name).trim(), force: !!a.force }, `
$words = @($p.q -split '\\s+' | Where-Object { $_ })
$procs = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.Id -ne $PID } | Where-Object {
  $hay = "$($_.ProcessName) $($_.MainWindowTitle)"; $ok = $true
  foreach ($w in $words) { if ($hay -notlike "*$w*") { $ok = $false } }; $ok }
if (-not $procs) { "ERROR: no running window matches '$($p.q)' (use list_windows to see names)"; exit }
$names = @()
foreach ($pr in $procs) { $names += $pr.ProcessName; if ($p.force) { try { $pr.Kill() } catch {} } else { [void]$pr.CloseMainWindow() } }
Start-Sleep -Seconds 3
$left = @($procs | Where-Object { -not $_.HasExited })
$title = ($names | Select-Object -Unique) -join ', '
if ($left.Count -eq 0) { "Closed: $($p.q) ($title)" } else { "Close requested for $($p.q) ($title), but $($left.Count) window(s) are still open (the app may be asking to save). Use force=true only if the user agrees." }`);
      const r = await ps(script, { signal: ctx.signal, timeoutMs: 30000 });
      return r.out.trim() || r.err.trim() || 'ERROR: no output';
    }
  });

  const UIA = `
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y); [DllImport("user32.dll")] public static extern void mouse_event(uint f,uint dx,uint dy,uint d,UIntPtr e);' -Name U -Namespace W
$AE = [System.Windows.Automation.AutomationElement]
function Get-Win($title) {
  if ($title) {
    $all = $AE::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)
    foreach ($w in $all) { if ($w.Current.Name -like "*$title*") { return $w } }
    return $null
  }
  $h = [W.U]::GetForegroundWindow()
  if ($h -eq [IntPtr]::Zero) { return $null }
  return $AE::FromHandle($h)
}
function Get-Items($win) {
  $types = 'Button','Edit','MenuItem','TabItem','ListItem','CheckBox','RadioButton','ComboBox','Hyperlink','TreeItem','DataItem','SplitButton'
  $conds = [System.Windows.Automation.Condition[]]@($types | ForEach-Object { [System.Windows.Automation.PropertyCondition]::new($AE::ControlTypeProperty, [System.Windows.Automation.ControlType]::$_) })
  $or = [System.Windows.Automation.OrCondition]::new($conds)
  $off = [System.Windows.Automation.PropertyCondition]::new($AE::IsOffscreenProperty, $false)
  return $win.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.AndCondition]::new($or, $off))
}
function Find-Item($items, $q, $type) {
  foreach ($e in $items) { if ((-not $type -or $e.Current.ControlType.ProgrammaticName -like "*$type*") -and $e.Current.Name -eq $q) { return $e } }
  foreach ($e in $items) { if ((-not $type -or $e.Current.ControlType.ProgrammaticName -like "*$type*") -and $e.Current.Name -like "*$q*") { return $e } }
  return $null
}
function Click-Center($e) {
  $r = $e.Current.BoundingRectangle
  [W.U]::SetCursorPos([int]($r.X + $r.Width/2), [int]($r.Y + $r.Height/2)); Start-Sleep -Milliseconds 60
  [W.U]::mouse_event(2,0,0,0,[UIntPtr]::Zero); [W.U]::mouse_event(4,0,0,0,[UIntPtr]::Zero)
}
`;

  add({
    name: 'ui_list', category: 'gui', description: 'List interactive elements (buttons, inputs, tabs, menu items, links) of a window as text: type | name | center x,y. Works with any model, no screenshot needed. window = part of the window title; omit for the active window.',
    schema: { type: 'object', properties: { window: { type: 'string' } } },
    summarize: (a) => oneLine(a.window || 'активное окно'),
    async run(a, ctx) {
      const e = winOnly(); if (e) return e;
      const script = UIA + withArgs({ window: a.window || '' }, `
$win = Get-Win $p.window
if (-not $win) { 'ERROR: window not found (use list_windows)'; exit }
"Window: " + $win.Current.Name
$n = 0
foreach ($e in (Get-Items $win)) {
  $name = ($e.Current.Name -replace '[\\r\\n]+',' ').Trim()
  if (-not $name) { continue }
  $r = $e.Current.BoundingRectangle
  $t = $e.Current.ControlType.ProgrammaticName -replace 'ControlType\\.',''
  "{0} | {1} | {2},{3}" -f $t, $name, [int]($r.X + $r.Width/2), [int]($r.Y + $r.Height/2)
  $n++; if ($n -ge 150) { '… (limit 150 elements)'; break }
}
if ($n -eq 0) { '(no named interactive elements: the app does not expose accessibility info; try key_press shortcuts)' }`);
      const r = await ps(script, { signal: ctx.signal, timeoutMs: 60000 });
      return clip(r.out.trim() || r.err.trim() || 'ERROR: no output', 12000);
    }
  });

  add({
    name: 'ui_click', category: 'gui', danger: true,
    description: 'Click a UI element by its visible name (from ui_list) using Windows UI Automation. No screenshot or coordinates needed. window = part of the title (default: active window); type = optional control type filter (Button, Edit, TabItem, MenuItem, Hyperlink).',
    schema: { type: 'object', properties: { name: { type: 'string' }, window: { type: 'string' }, type: { type: 'string' } }, required: ['name'] },
    summarize: (a) => oneLine(a.name), preview: (a) => `Нажать элемент «${a.name}»${a.window ? ' в окне «' + a.window + '»' : ' в активном окне'}`,
    async run(a, ctx) {
      const e = winOnly(); if (e) return e;
      const script = UIA + withArgs({ name: a.name || '', window: a.window || '', type: a.type || '' }, `
$win = Get-Win $p.window
if (-not $win) { 'ERROR: window not found (use list_windows)'; exit }
$m = Find-Item (Get-Items $win) $p.name $p.type
if (-not $m) { "ERROR: element '$($p.name)' not found (call ui_list to see names)"; exit }
try { $rc = $m.Current.BoundingRectangle; \"@rect:$([int]$rc.X),$([int]$rc.Y),$([int]$rc.Width),$([int]$rc.Height)\" } catch {}
try { $m.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); "Invoked: " + $m.Current.Name; exit } catch {}
try { $m.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select(); "Selected: " + $m.Current.Name; exit } catch {}
try { $m.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Toggle(); "Toggled: " + $m.Current.Name; exit } catch {}
Click-Center $m
"Clicked: " + $m.Current.Name`);
      const r = await ps(script, { signal: ctx.signal, timeoutMs: 60000 });
      let out = r.out.trim();
      const mm = out.match(/@rect:(-?\d+),(-?\d+),(-?\d+),(-?\d+)/);
      if (mm) { out = out.replace(/@rect:[^\r\n]*\r?\n?/, '').trim(); act(ctx, { kind: 'ui', name: a.name, rect: { x: +mm[1], y: +mm[2], w: +mm[3], h: +mm[4] } }); }
      return out || r.err.trim() || 'ERROR: no output';
    }
  });

  add({
    name: 'ui_type', category: 'gui', danger: true,
    description: 'Put text into an input field found by its name (from ui_list). Without name, pastes into the currently focused control.',
    schema: { type: 'object', properties: { text: { type: 'string' }, name: { type: 'string' }, window: { type: 'string' } }, required: ['text'] },
    summarize: (a) => oneLine((a.name ? a.name + ': ' : '') + a.text), preview: (a) => `Ввести текст${a.name ? ' в поле «' + a.name + '»' : ' в активное поле'}:\n\n${a.text}`,
    async run(a, ctx) {
      const e = winOnly(); if (e) return e;
      act(ctx, { kind: 'type', text: String(a.text ?? ''), name: a.name });
      const script = UIA + withArgs({ name: a.name || '', text: a.text ?? '', window: a.window || '' }, `
Add-Type -AssemblyName System.Windows.Forms
if ($p.name) {
  $win = Get-Win $p.window
  if (-not $win) { 'ERROR: window not found'; exit }
  $m = Find-Item (Get-Items $win) $p.name 'Edit'
  if (-not $m) { $m = Find-Item (Get-Items $win) $p.name 'ComboBox' }
  if (-not $m) { "ERROR: input '$($p.name)' not found (call ui_list)"; exit }
  try { $m.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($p.text); "Set value of: " + $m.Current.Name; exit } catch {}
  try { $m.SetFocus() } catch { Click-Center $m }
  Start-Sleep -Milliseconds 120
}
[System.Windows.Forms.Clipboard]::SetText($p.text)
[System.Windows.Forms.SendKeys]::SendWait('^v')
"Pasted text"`);
      const r = await ps(script, { signal: ctx.signal, timeoutMs: 60000 });
      return r.out.trim() || r.err.trim() || 'ERROR: no output';
    }
  });

  // ======== Полное управление ПК: мышь, клавиатура, окна, процессы, система, буфер обмена, администратор ========
  const KB_PRELUDE = `Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);' -Name K -Namespace W3\n`;
  const MOUSE_PRELUDE = `Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y); [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p); [DllImport("user32.dll")] public static extern void mouse_event(uint f,int dx,int dy,int d,UIntPtr e); [DllImport("user32.dll")] public static extern int GetSystemMetrics(int n); public struct POINT{public int X;public int Y;}' -Name M -Namespace W2\n`;
  const BTN = { left: [0x2, 0x4], right: [0x8, 0x10], middle: [0x20, 0x40] };
  const pt = (a, kx = 'x', ky = 'y') => scalePt({ x: a[kx], y: a[ky] });

  add({
    name: 'mouse_position', category: 'gui', description: 'Get the current mouse cursor position and the screen size.',
    schema: { type: 'object', properties: {} },
    async run(a, ctx) {
      const e = winOnly(); if (e) return e;
      const r = await ps(MOUSE_PRELUDE + `$p = New-Object W2.M+POINT; [void][W2.M]::GetCursorPos([ref]$p); "cursor: $($p.X),$($p.Y); screen: $([W2.M]::GetSystemMetrics(0))x$([W2.M]::GetSystemMetrics(1))"`, { signal: ctx.signal, timeoutMs: 15000 });
      return r.out.trim() || r.err.trim() || 'ERROR: no output';
    }
  });

  add({
    name: 'mouse_move', category: 'gui', danger: true, description: 'Move the mouse cursor to (x, y). Coordinates are in the last screenshot\'s pixel space (or real screen pixels if no screenshot was taken).',
    schema: { type: 'object', properties: { x: { type: 'integer' }, y: { type: 'integer' } }, required: ['x', 'y'] },
    summarize: (a) => `(${a.x}, ${a.y})`, preview: (a) => `Переместить курсор в точку (${a.x}, ${a.y})`,
    async run(a, ctx) {
      const e = winOnly(); if (e) return e;
      const p = pt(a); act(ctx, { kind: 'move', x: p.x, y: p.y });
      const r = await ps(MOUSE_PRELUDE + `[void][W2.M]::SetCursorPos(${p.x},${p.y}); "Moved to ${p.x},${p.y}"`, { signal: ctx.signal, timeoutMs: 15000 });
      return r.out.trim() || r.err.trim() || 'ERROR: no output';
    }
  });

  add({
    name: 'mouse_click', category: 'gui', danger: true, description: 'Click the mouse. Optional x,y moves first (last-screenshot coordinates). button: left|right|middle; clicks: 1 (single), 2 (double), 3 (triple).',
    schema: { type: 'object', properties: { x: { type: 'integer' }, y: { type: 'integer' }, button: { type: 'string', enum: ['left', 'right', 'middle'] }, clicks: { type: 'integer' } } },
    summarize: (a) => `${a.button || 'left'} ×${a.clicks || 1}${a.x != null ? ` в (${a.x}, ${a.y})` : ''}`,
    preview: (a) => `Клик мышью: кнопка ${a.button || 'left'}, ${a.clicks || 1} раз(а)${a.x != null ? `, в точке (${a.x}, ${a.y})` : ', на месте курсора'}`,
    async run(a, ctx) {
      const e = winOnly(); if (e) return e;
      const [d, u] = BTN[a.button] || BTN.left; const n = Math.min(3, Math.max(1, a.clicks || 1));
      const move = a.x != null && a.y != null ? (() => { const p = pt(a); return `[void][W2.M]::SetCursorPos(${p.x},${p.y}); Start-Sleep -Milliseconds 60; `; })() : '';
      const r = await ps(MOUSE_PRELUDE + move + `1..${n} | % { [W2.M]::mouse_event(${d},0,0,0,[UIntPtr]::Zero); [W2.M]::mouse_event(${u},0,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 70 }; "Clicked"`, { signal: ctx.signal, timeoutMs: 15000 });
      return r.out.trim() || r.err.trim() || 'ERROR: no output';
    }
  });

  add({
    name: 'mouse_drag', category: 'gui', danger: true, description: 'Press the mouse button at (x, y), drag to (x2, y2) and release. Use for sliders, selecting text, moving windows and files.',
    schema: { type: 'object', properties: { x: { type: 'integer' }, y: { type: 'integer' }, x2: { type: 'integer' }, y2: { type: 'integer' }, button: { type: 'string', enum: ['left', 'right', 'middle'] }, duration_ms: { type: 'integer' } }, required: ['x', 'y', 'x2', 'y2'] },
    summarize: (a) => `(${a.x},${a.y}) → (${a.x2},${a.y2})`, preview: (a) => `Перетащить мышью из (${a.x}, ${a.y}) в (${a.x2}, ${a.y2})`,
    async run(a, ctx) {
      const e = winOnly(); if (e) return e;
      const [d, u] = BTN[a.button] || BTN.left; const p1 = pt(a), p2 = pt(a, 'x2', 'y2'); const ms = Math.min(5000, Math.max(100, a.duration_ms || 500));
      const r = await ps(MOUSE_PRELUDE + `[void][W2.M]::SetCursorPos(${p1.x},${p1.y}); Start-Sleep -Milliseconds 80; [W2.M]::mouse_event(${d},0,0,0,[UIntPtr]::Zero); $n=20; for($i=1;$i -le $n;$i++){ [void][W2.M]::SetCursorPos([int](${p1.x}+(${p2.x}-${p1.x})*$i/$n),[int](${p1.y}+(${p2.y}-${p1.y})*$i/$n)); Start-Sleep -Milliseconds ${Math.round(ms / 20)} }; [W2.M]::mouse_event(${u},0,0,0,[UIntPtr]::Zero); "Dragged"`, { signal: ctx.signal, timeoutMs: 20000 });
      return r.out.trim() || r.err.trim() || 'ERROR: no output';
    }
  });

  add({
    name: 'mouse_scroll', category: 'gui', danger: true, description: 'Scroll the mouse wheel at the cursor (or at x,y). amount > 0 scrolls up / right, amount < 0 down / left (1 = one notch). horizontal=true for sideways.',
    schema: { type: 'object', properties: { amount: { type: 'integer' }, horizontal: { type: 'boolean' }, x: { type: 'integer' }, y: { type: 'integer' } }, required: ['amount'] },
    summarize: (a) => `${a.amount > 0 ? '↑' : '↓'} ${Math.abs(a.amount)}${a.horizontal ? ' (горизонтально)' : ''}`, preview: (a) => `Прокрутить колесо мыши: ${a.amount}${a.horizontal ? ' (по горизонтали)' : ''}`,
    async run(a, ctx) {
      const e = winOnly(); if (e) return e;
      const delta = Math.max(-50, Math.min(50, a.amount | 0)) * 120;
      const move = a.x != null && a.y != null ? (() => { const p = pt(a); return `[void][W2.M]::SetCursorPos(${p.x},${p.y}); Start-Sleep -Milliseconds 60; `; })() : '';
      const r = await ps(MOUSE_PRELUDE + move + `[W2.M]::mouse_event(${a.horizontal ? '0x1000' : '0x0800'},0,0,${delta},[UIntPtr]::Zero); "Scrolled"`, { signal: ctx.signal, timeoutMs: 15000 });
      return r.out.trim() || r.err.trim() || 'ERROR: no output';
    }
  });

  // key_press переопределяем: любые сочетания, включая клавишу Win (SendKeys её не умеет)
  const oldKey = T.findIndex((t) => t.name === 'key_press'); if (oldKey >= 0) T.splice(oldKey, 1);
  add({
    name: 'key_press', category: 'gui', danger: true,
    description: 'Press a key or shortcut: "enter", "ctrl+c", "alt+tab", "win+r", "win+d", "ctrl+shift+esc", "f5", "volume_up". times = repeat count (default 1).',
    schema: { type: 'object', properties: { keys: { type: 'string' }, times: { type: 'integer' } }, required: ['keys'] },
    summarize: (a) => oneLine(a.keys), preview: (a) => 'Нажать: ' + a.keys + (a.times > 1 ? ` ×${a.times}` : ''),
    async run(a, ctx) {
      const e = winOnly(); if (e) return e;
      const c = parseCombo(a.keys);
      if (!c) return 'ERROR: unsupported key combination (examples: enter, ctrl+c, win+r, alt+f4, f5)';
      const seq = [...c.mods.map((v) => [v, 0]), [c.key, 0], [c.key, 2], ...c.mods.slice().reverse().map((v) => [v, 2])]
        .map(([v, f]) => `[W3.K]::keybd_event(${v},0,${f | (EXTENDED.has(v) ? 1 : 0)},[UIntPtr]::Zero)`).join('; Start-Sleep -Milliseconds 25; ');
      const times = Math.min(20, Math.max(1, a.times || 1));
      const r = await ps(KB_PRELUDE + `1..${times} | % { ${seq}; Start-Sleep -Milliseconds 60 }; "Pressed"`, { signal: ctx.signal, timeoutMs: 20000 });
      return r.code === 0 ? `Pressed ${a.keys}${times > 1 ? ' ×' + times : ''}` : `ERROR: ${r.err || r.out}`;
    }
  });

  add({
    name: 'media_control', category: 'system', description: 'Media and volume keys: play_pause, next, prev, volume_up, volume_down, mute. times = repeat (volume steps are ~2%).',
    schema: { type: 'object', properties: { action: { type: 'string', enum: ['play_pause', 'next', 'prev', 'volume_up', 'volume_down', 'mute'] }, times: { type: 'integer' } }, required: ['action'] },
    summarize: (a) => `${a.action}${a.times > 1 ? ' ×' + a.times : ''}`,
    async run(a, ctx) {
      const e = winOnly(); if (e) return e;
      const vk = { play_pause: 0xB3, next: 0xB0, prev: 0xB1, volume_up: 0xAF, volume_down: 0xAE, mute: 0xAD }[a.action];
      if (!vk) return 'ERROR: unknown action';
      const n = Math.min(50, Math.max(1, a.times || 1));
      const r = await ps(KB_PRELUDE + `1..${n} | % { [W3.K]::keybd_event(${vk},0,1,[UIntPtr]::Zero); [W3.K]::keybd_event(${vk},0,3,[UIntPtr]::Zero); Start-Sleep -Milliseconds 40 }; "Done"`, { signal: ctx.signal, timeoutMs: 20000 });
      return r.code === 0 ? `Done: ${a.action}${n > 1 ? ' ×' + n : ''}` : `ERROR: ${r.err || r.out}`;
    }
  });

  add({
    name: 'window_control', category: 'gui', danger: true,
    description: 'Control a window found by part of its title or process name: minimize, maximize, restore, close, focus, topmost (keep on top), move (x,y), resize (width,height).',
    schema: { type: 'object', properties: { title: { type: 'string' }, action: { type: 'string', enum: ['minimize', 'maximize', 'restore', 'close', 'focus', 'topmost', 'move', 'resize'] }, x: { type: 'integer' }, y: { type: 'integer' }, width: { type: 'integer' }, height: { type: 'integer' } }, required: ['title', 'action'] },
    summarize: (a) => `${a.action}: ${oneLine(a.title, 50)}`, preview: (a) => `Окно «${a.title}»: ${a.action}${a.x != null ? ` → (${a.x}, ${a.y})` : ''}${a.width != null ? ` размер ${a.width}×${a.height}` : ''}`,
    async run(a, ctx) {
      const e = winOnly(); if (e) return e;
      const script = withArgs({ q: a.title || '', act: a.action, x: a.x ?? null, y: a.y ?? null, w: a.width ?? null, h: a.height ?? null }, `
Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h,int c); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h); [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h,int x,int y,int w,int ht,bool r); [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h,out RECT r); [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h,IntPtr a,int x,int y,int cx,int cy,uint f); public struct RECT{public int L;public int T;public int R;public int B;}' -Name V -Namespace W4
$words = @($p.q -split '\\\\s+' | Where-Object { $_ })
$pr = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 } | Where-Object { $hay = "$($_.ProcessName) $($_.MainWindowTitle)"; $ok=$true; foreach ($w in $words) { if ($hay -notlike "*$w*") { $ok=$false } }; $ok } | Select-Object -First 1
if (-not $pr) { "ERROR: window '$($p.q)' not found (use list_windows)"; exit }
$h = $pr.MainWindowHandle
switch ($p.act) {
  'minimize' { [void][W4.V]::ShowWindowAsync($h,6) }
  'maximize' { [void][W4.V]::ShowWindowAsync($h,3) }
  'restore'  { [void][W4.V]::ShowWindowAsync($h,9) }
  'focus'    { [void][W4.V]::ShowWindowAsync($h,9); [void][W4.V]::SetForegroundWindow($h) }
  'close'    { [void]$pr.CloseMainWindow() }
  'topmost'  { [void][W4.V]::SetWindowPos($h,[IntPtr](-1),0,0,0,0,0x3) }
  { $_ -in 'move','resize' } { $r = New-Object W4.V+RECT; [void][W4.V]::GetWindowRect($h,[ref]$r); $x = if ($null -ne $p.x) { $p.x } else { $r.L }; $y = if ($null -ne $p.y) { $p.y } else { $r.T }; $w = if ($null -ne $p.w) { $p.w } else { $r.R-$r.L }; $ht = if ($null -ne $p.h) { $p.h } else { $r.B-$r.T }; [void][W4.V]::MoveWindow($h,$x,$y,$w,$ht,$true) }
}
"OK: $($p.act) $($pr.ProcessName) - $($pr.MainWindowTitle)"`);
      const r = await ps(script, { signal: ctx.signal, timeoutMs: 20000 });
      return r.out.trim() || r.err.trim() || 'ERROR: no output';
    }
  });

  add({
    name: 'process_list', category: 'system', description: 'List running processes with memory use and window titles (top 40 by memory). Optional filter by name.',
    schema: { type: 'object', properties: { filter: { type: 'string' } } },
    summarize: (a) => oneLine(a.filter || 'все'),
    async run(a, ctx) {
      const e = winOnly(); if (e) return e;
      const script = withArgs({ f: a.filter || '' }, `Get-Process | Where-Object { -not $p.f -or $_.ProcessName -like "*$($p.f)*" -or $_.MainWindowTitle -like "*$($p.f)*" } | Sort-Object WS -Descending | Select-Object -First 40 | ForEach-Object { "{0} | {1} | {2} MB | {3}" -f $_.Id, $_.ProcessName, [int]($_.WS/1MB), $_.MainWindowTitle }`);
      const r = await ps(script, { signal: ctx.signal, timeoutMs: 30000 });
      return r.out.trim() || r.err.trim() || '(no processes)';
    }
  });

  add({
    name: 'process_kill', category: 'system', danger: true, description: 'Terminate a process by pid or by exact process name (e.g. "notepad"). Unsaved data in it is lost.',
    schema: { type: 'object', properties: { pid: { type: 'integer' }, name: { type: 'string' } } },
    summarize: (a) => a.pid ? `pid ${a.pid}` : oneLine(a.name || ''), preview: (a) => `Завершить процесс ${a.pid ? 'pid ' + a.pid : '«' + a.name + '»'}\\nНесохранённые данные в нём будут потеряны.`,
    async run(a, ctx) {
      const e = winOnly(); if (e) return e;
      if (!a.pid && !a.name) return 'ERROR: give pid or name';
      const script = withArgs({ pid: a.pid ?? null, name: a.name || '' }, `if ($null -ne $p.pid) { Stop-Process -Id $p.pid -Force -ErrorAction Stop; "Killed pid $($p.pid)" } else { $n = Stop-Process -Name $p.name -Force -ErrorAction Stop -PassThru; "Killed: " + (($n | ForEach-Object { $_.Id }) -join ', ') }`);
      const r = await ps(script, { signal: ctx.signal, timeoutMs: 20000 });
      return r.out.trim() || ('ERROR: ' + (r.err.trim() || 'failed'));
    }
  });

  add({
    name: 'system_info', category: 'system', description: 'OS, CPU, RAM, disks, screens, uptime, battery, current user and whether the app runs as administrator.',
    schema: { type: 'object', properties: {} },
    async run(a, ctx) {
      if (!IS_WIN) return `${os.type()} ${os.release()}, ${os.cpus()[0]?.model}, RAM ${Math.round(os.totalmem() / 1e9)} GB, user ${os.userInfo().username}`;
      const r = await ps(`$o=Get-CimInstance Win32_OperatingSystem; $c=Get-CimInstance Win32_Processor | Select-Object -First 1; "OS: $($o.Caption) $($o.Version)"; "CPU: $($c.Name)"; "RAM: $([math]::Round($o.TotalVisibleMemorySize/1MB,1)) GB total, $([math]::Round($o.FreePhysicalMemory/1MB,1)) GB free"; Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | ForEach-Object { "Disk $($_.DeviceID) $([math]::Round($_.FreeSpace/1GB,1)) GB free of $([math]::Round($_.Size/1GB,1)) GB" }; Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Screen]::AllScreens | ForEach-Object { "Screen: $($_.Bounds.Width)x$($_.Bounds.Height)" + $(if ($_.Primary) { ' (primary)' } else { '' }) }; "Uptime: $([int]((Get-Date) - $o.LastBootUpTime).TotalHours) h"; "User: $env:USERNAME"; $b=Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue; if ($b) { "Battery: $($b.EstimatedChargeRemaining)%" }; $admin=([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator); "Administrator: $admin"`, { signal: ctx.signal, timeoutMs: 40000 });
      return r.out.trim() || r.err.trim() || 'ERROR: no output';
    }
  });

  add({
    name: 'clipboard_get', category: 'system', danger: true, description: 'Read the text currently in the clipboard (may contain private data).',
    schema: { type: 'object', properties: {} }, preview: () => 'Прочитать текст из буфера обмена и показать его модели. В буфере могут быть пароли и личные данные.',
    async run(a, ctx) {
      const e = winOnly(); if (e) return e;
      const r = await ps('$t = Get-Clipboard -Raw; if ($t) { $t } else { "(clipboard is empty or not text)" }', { signal: ctx.signal, timeoutMs: 15000 });
      return clip(r.out.trim() || r.err.trim() || '(empty)', 6000);
    }
  });
  add({
    name: 'clipboard_set', category: 'system', danger: true, description: 'Put text into the clipboard (replaces its current content).',
    schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    summarize: (a) => oneLine(a.text), preview: (a) => 'Записать в буфер обмена (заменит текущее содержимое):\\n\\n' + clip(String(a.text ?? ''), 1500),
    async run(a, ctx) {
      const e = winOnly(); if (e) return e;
      const r = await ps(withArgs({ t: String(a.text ?? '') }, 'Set-Clipboard -Value $p.t; "Clipboard updated"'), { signal: ctx.signal, timeoutMs: 15000 });
      return r.out.trim() || r.err.trim() || 'ERROR: no output';
    }
  });

  add({
    name: 'wait', category: 'system', description: 'Wait N seconds (max 30), e.g. for an app window to appear after open_app.',
    schema: { type: 'object', properties: { seconds: { type: 'number' } }, required: ['seconds'] },
    summarize: (a) => `${a.seconds} с`,
    run: (a, ctx) => new Promise((resolve, reject) => {
      const s = Math.min(30, Math.max(0.2, Number(a.seconds) || 1));
      const t = setTimeout(() => resolve(`Waited ${s} s`), s * 1000);
      ctx.signal?.addEventListener('abort', () => { clearTimeout(t); reject(Object.assign(new Error('aborted'), { name: 'AbortError' })); }, { once: true });
    })
  });

  add({
    name: 'registry_read', category: 'system', description: 'Read a Windows registry key or value (read-only), e.g. HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run.',
    schema: { type: 'object', properties: { path: { type: 'string' }, name: { type: 'string' } }, required: ['path'] },
    summarize: (a) => oneLine(a.path),
    async run(a, ctx) {
      const e = winOnly(); if (e) return e;
      if (!/^(HKCU|HKLM|HKCR|HKU|HKCC):/i.test(a.path || '')) return 'ERROR: path must start with HKCU:, HKLM:, HKCR:, HKU: or HKCC:';
      const script = withArgs({ path: a.path, name: a.name || '' }, `try { if ($p.name) { (Get-ItemProperty -Path $p.path -Name $p.name -ErrorAction Stop).($p.name) } else { Get-ItemProperty -Path $p.path -ErrorAction Stop | Format-List | Out-String } } catch { "ERROR: " + $_.Exception.Message }`);
      const r = await ps(script, { signal: ctx.signal, timeoutMs: 20000 });
      return clip(r.out.trim() || r.err.trim() || '(empty)', 6000);
    }
  });

  // ---- файловые операции ----
  const inside = (p) => resolveIn(S(), p);
  const outside = (p) => { const r = inside(p); return r && path.relative(workspaceRoot(S()), r).startsWith('..') ? ' (ВНЕ рабочей папки)' : ''; };
  add({
    name: 'make_dir', category: 'files', danger: true, description: 'Create a folder (with parents).',
    schema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    summarize: (a) => oneLine(a.path), preview: (a) => `Создать папку: ${a.path}${outside(a.path)}`,
    async run(a) { const p = inside(a.path); if (!p) return 'ERROR: path is outside the allowed area'; await fsp.mkdir(p, { recursive: true }); return `Created ${p}`; }
  });
  add({
    name: 'copy_path', category: 'files', danger: true, description: 'Copy a file or folder to a new path.',
    schema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' } }, required: ['from', 'to'] },
    summarize: (a) => oneLine(`${a.from} → ${a.to}`), preview: (a) => `Копировать:\\n${a.from}${outside(a.from)}\\n→ ${a.to}${outside(a.to)}`,
    async run(a) { const f = inside(a.from), t = inside(a.to); if (!f || !t) return 'ERROR: path is outside the allowed area'; if (!fs.existsSync(f)) return 'ERROR: source does not exist'; await fsp.cp(f, t, { recursive: true, errorOnExist: true, force: false }); return `Copied to ${t}`; }
  });
  add({
    name: 'move_path', category: 'files', danger: true, description: 'Move or rename a file or folder.',
    schema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' } }, required: ['from', 'to'] },
    summarize: (a) => oneLine(`${a.from} → ${a.to}`), preview: (a) => `Переместить / переименовать:\\n${a.from}${outside(a.from)}\\n→ ${a.to}${outside(a.to)}`,
    async run(a) { const f = inside(a.from), t = inside(a.to); if (!f || !t) return 'ERROR: path is outside the allowed area'; if (!fs.existsSync(f)) return 'ERROR: source does not exist'; if (fs.existsSync(t)) return 'ERROR: destination already exists'; await fsp.mkdir(path.dirname(t), { recursive: true }); await fsp.rename(f, t); return `Moved to ${t}`; }
  });
  add({
    name: 'delete_path', category: 'files', danger: true, description: 'Delete a file or folder (moved to the Recycle Bin when possible).',
    schema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    summarize: (a) => oneLine(a.path), preview: (a) => `УДАЛИТЬ: ${a.path}${outside(a.path)}\\nБудет перемещено в корзину, если это возможно.`,
    async run(a) {
      const p = inside(a.path); if (!p) return 'ERROR: path is outside the allowed area';
      if (!fs.existsSync(p)) return 'ERROR: does not exist';
      if (p === path.parse(p).root || p === workspaceRoot(S())) return 'ERROR: refusing to delete a drive root or the workspace root';
      if (trash) { await trash(p); return `Moved to Recycle Bin: ${p}`; }
      await fsp.rm(p, { recursive: true, force: true }); return `Deleted ${p}`;
    }
  });

  // ---- права администратора (UAC): включается отдельным переключателем в настройках ----
  add({
    name: 'run_admin', category: 'admin', danger: true, noSession: true,
    description: 'Run a PowerShell command with ADMINISTRATOR rights (Windows shows a UAC prompt the user must accept). Use only when a normal command fails for lack of permissions (services, system files, registry HKLM, installing software).',
    schema: { type: 'object', properties: { command: { type: 'string' }, timeout_sec: { type: 'integer' } }, required: ['command'] },
    summarize: (a) => oneLine(a.command, 100),
    preview: (a) => '⚠ ОТ ИМЕНИ АДМИНИСТРАТОРА (появится окно UAC):\\n\\n' + a.command,
    async run(a, ctx) {
      const e = winOnly(); if (e) return e;
      if (!String(a.command || '').trim()) return 'ERROR: empty command';
      const out = path.join(os.tmpdir(), `orbit-admin-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.txt`);
      const inner = `$ErrorActionPreference='Continue'; [Console]::OutputEncoding=[System.Text.Encoding]::UTF8; & { ${a.command} } *>&1 | Out-File -FilePath '${out.replace(/'/g, "''")}' -Encoding utf8; Add-Content -Path '${out.replace(/'/g, "''")}' -Value ("[exit code: " + $LASTEXITCODE + "]")`;
      const enc = Buffer.from(inner, 'utf16le').toString('base64');
      const timeout = Math.min(600, Math.max(10, a.timeout_sec || 120)) * 1000;
      const r = await ps(`try { Start-Process powershell.exe -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-EncodedCommand','${enc}'; 'launched' } catch { 'ERROR: ' + $_.Exception.Message }`, { signal: ctx.signal, timeoutMs: timeout });
      if (r.timedOut) return `TIMEOUT after ${timeout / 1000}s`;
      let body = ''; try { body = (await fsp.readFile(out, 'utf8')).replace(/^\uFEFF/, ''); } catch { /* файла нет */ }
      try { await fsp.rm(out, { force: true }); } catch { /* ок */ }
      if (/^ERROR/.test(r.out.trim()) && !body) return /canceled|отмен/i.test(r.out) ? 'ERROR: the user declined the UAC prompt' : r.out.trim();
      return clip(body.trim() || '(no output)', 12000);
    }
  });

  for (const t of extra) add(t);   // навыки, память, вопросы пользователю, MCP

  return { list: T, find: (n) => T.find((t) => t.name === n), state, add };
}

// Виртуальные коды клавиш Windows: нужны, чтобы нажимать любые сочетания, в том числе с клавишей Win.
const VK = { ctrl: 0x11, control: 0x11, shift: 0x10, alt: 0x12, win: 0x5B, meta: 0x5B, super: 0x5B, enter: 0x0D, return: 0x0D, tab: 0x09, esc: 0x1B, escape: 0x1B, space: 0x20, backspace: 0x08, delete: 0x2E, del: 0x2E, insert: 0x2D, home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22, left: 0x25, up: 0x26, right: 0x27, down: 0x28, printscreen: 0x2C, capslock: 0x14, numlock: 0x90, volume_up: 0xAF, volume_down: 0xAE, volume_mute: 0xAD, media_play_pause: 0xB3, media_next: 0xB0, media_prev: 0xB1, ',': 0xBC, '.': 0xBE, '-': 0xBD, '=': 0xBB, ';': 0xBA, '/': 0xBF, '`': 0xC0, '[': 0xDB, '\\': 0xDC, ']': 0xDD, "'": 0xDE, plus: 0xBB };
const EXTENDED = new Set([0x5B, 0x2D, 0x2E, 0x24, 0x23, 0x21, 0x22, 0x25, 0x26, 0x27, 0x28, 0xAF, 0xAE, 0xAD, 0xB3, 0xB0, 0xB1]);
const MODS = new Set([0x11, 0x10, 0x12, 0x5B]);
// 'ctrl+shift+s' → { mods: [0x11, 0x10], key: 0x53 };  null, если сочетание не распознано
function parseCombo(spec) {
  const parts = String(spec || '').toLowerCase().split('+').map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return null;
  const mods = []; let key = null;
  for (const p of parts) {
    let vk = VK[p];
    if (vk === undefined && /^[a-z]$/.test(p)) vk = p.toUpperCase().charCodeAt(0);
    else if (vk === undefined && /^[0-9]$/.test(p)) vk = p.charCodeAt(0);
    else if (vk === undefined && /^f([1-9]|1[0-9]|2[0-4])$/.test(p)) vk = 0x70 + Number(p.slice(1)) - 1;
    if (vk === undefined) return null;
    if (MODS.has(vk) && parts.length > 1 && p !== parts[parts.length - 1]) mods.push(vk);
    else if (key === null) key = vk; else return null;
  }
  if (key === null && mods.length) { key = mods.pop(); }
  return key === null ? null : { mods, key };
}

function toSendKeys(spec) {
  const parts = spec.toLowerCase().split('+').map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return null;
  const special = { enter: '{ENTER}', tab: '{TAB}', esc: '{ESC}', escape: '{ESC}', space: ' ', backspace: '{BACKSPACE}', delete: '{DELETE}', del: '{DELETE}', up: '{UP}', down: '{DOWN}', left: '{LEFT}', right: '{RIGHT}', home: '{HOME}', end: '{END}', pageup: '{PGUP}', pagedown: '{PGDN}' };
  let mods = '', key = null;
  for (const p of parts) {
    if (p === 'ctrl' || p === 'control') mods += '^';
    else if (p === 'alt') mods += '%';
    else if (p === 'shift') mods += '+';
    else if (p === 'win' || p === 'meta') return null;   // SendKeys не умеет Win
    else if (special[p]) key = special[p];
    else if (/^f([1-9]|1[0-6])$/.test(p)) key = `{${p.toUpperCase()}}`;
    else if (p.length === 1) key = /[+^%~(){}[\]]/.test(p) ? `{${p}}` : p;
    else return null;
  }
  return key ? mods + key : null;
}

function htmlToText(html, max) {
  let t = String(html).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/gi, ' ').replace(/<[^>]+>/g, ' ');
  t = t.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max) + '…' : t;
}

module.exports = { createTools, workspaceRoot, resolveIn, protect, toSendKeys, parseCombo, IS_WIN };
