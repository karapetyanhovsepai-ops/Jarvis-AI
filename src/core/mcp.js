'use strict';
// Клиент MCP (Model Context Protocol) по stdio: подключает внешние серверы инструментов
// (браузер Playwright, файловые серверы и т.д.), и их инструменты становятся доступны агенту.
const { spawn, spawnSync } = require('child_process');

// На Windows сервер запускается через cmd (npx.cmd): обычный kill() убивает только cmd, а node-процессы остаются жить. Убиваем всё дерево.
function killTree(proc, platform = process.platform) {
  if (!proc) return;
  if (platform === 'win32' && proc.pid) { try { spawnSync('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true, timeout: 4000 }); } catch { /* ок */ } }
  try { proc.kill(); } catch { /* уже закрыт */ }
}

const IS_WIN = process.platform === 'win32';
const CMD_SHIMS = new Set(['npx', 'npm', 'pnpm', 'yarn', 'uvx', 'uv', 'pnpx', 'bunx']);
const winQuote = (a) => (/[\s"&|<>^()%!]/.test(a) ? '"' + String(a).replace(/"/g, '\\"') + '"' : String(a));

// На Windows npx/uvx — это .cmd-обёртки: их нельзя запустить напрямую, нужен shell.
function spawnSpec(command, args, platform = process.platform) {
  if (platform === 'win32') {
    const base = String(command).toLowerCase().replace(/\.(cmd|bat|exe)$/, '');
    if (CMD_SHIMS.has(base) || /\.(cmd|bat)$/i.test(command)) return { cmd: [command, ...args].map(winQuote).join(' '), args: [], shell: true };
  }
  return { cmd: command, args, shell: false };
}

class McpServer {
  constructor(cfg, { spawnFn = spawn, platform = process.platform } = {}) {
    this.cfg = cfg; this.spawnFn = spawnFn; this.platform = platform;
    this.state = 'off'; this.error = ''; this.tools = []; this.stderrTail = '';
    this.nextId = 1; this.pending = new Map(); this.buf = '';
  }

  start(timeoutMs = 60000) {
    this.state = 'starting'; this.error = '';
    const { cmd, args, shell } = spawnSpec(this.cfg.command, this.cfg.args || [], this.platform);
    return new Promise((resolve, reject) => {
      let p;
      try { p = this.spawnFn(cmd, args, { shell, windowsHide: true, cwd: this.cfg.cwd || undefined, env: { ...process.env, ...(this.cfg.env || {}) }, stdio: ['pipe', 'pipe', 'pipe'] }); }
      catch (e) { return this._fail(e.message, reject); }
      this.proc = p;
      p.on('error', (e) => this._fail(e.code === 'ENOENT' ? `команда «${this.cfg.command}» не найдена (установлена ли программа и есть ли она в PATH?)` : e.message, reject));
      p.on('close', (code) => { if (this.state === 'ready' || this.state === 'starting') { const m = `процесс завершился (код ${code}). ${this.stderrTail.slice(-300)}`.trim(); this._fail(m, reject); } });
      p.stdout.on('data', (d) => this._onData(d));
      p.stderr.on('data', (d) => { this.stderrTail = (this.stderrTail + d.toString('utf8')).slice(-2000); });
      this.request('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'Jarvis', version: '1.0' } }, timeoutMs)
        .then(async () => {
          this.notify('notifications/initialized');
          this.tools = await this._listTools();
          this.state = 'ready'; resolve(this);
        }).catch((e) => this._fail(e.message, reject));
    });
  }

  _fail(msg, reject) {
    if (this.state === 'error') return;
    this.state = 'error'; this.error = msg;
    for (const [, w] of this.pending) { clearTimeout(w.timer); w.reject(new Error(msg)); }
    this.pending.clear();
    killTree(this.proc, this.platform);
    reject?.(new Error(msg));
  }

  _onData(d) {
    this.buf += d.toString('utf8');
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).trim(); this.buf = this.buf.slice(i + 1);
      if (!line) continue;
      let msg; try { msg = JSON.parse(line); } catch { continue; }     // шум в stdout игнорируем
      if (msg.id !== undefined && this.pending.has(msg.id)) {
        const w = this.pending.get(msg.id); this.pending.delete(msg.id); clearTimeout(w.timer);
        msg.error ? w.reject(new Error(msg.error.message || 'MCP error')) : w.resolve(msg.result);
      } else if (msg.id !== undefined && msg.method) {
        // запросы от сервера (sampling, roots…) не поддерживаем — отвечаем ошибкой, чтобы он не ждал
        this._send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not supported by Jarvis' } });
      }
    }
  }

  _send(o) { try { this.proc.stdin.write(JSON.stringify(o) + '\n'); } catch { /* закрыт */ } }
  notify(method, params) { this._send({ jsonrpc: '2.0', method, params }); }
  request(method, params, timeoutMs = 120000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`MCP: сервер не ответил на ${method} за ${Math.round(timeoutMs / 1000)} с`)); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this._send({ jsonrpc: '2.0', id, method, params });
    });
  }

  async _listTools() {
    const all = []; let cursor;
    for (let i = 0; i < 10; i++) {
      const r = await this.request('tools/list', cursor ? { cursor } : {}, 30000);
      all.push(...(r.tools || [])); cursor = r.nextCursor; if (!cursor) break;
    }
    return all;
  }

  async call(name, args, timeoutMs = 120000) {
    if (this.state !== 'ready') throw new Error(`MCP-сервер «${this.cfg.name}» не подключён`);
    const r = await this.request('tools/call', { name, arguments: args || {} }, timeoutMs);
    const text = (r.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    const images = (r.content || []).filter((c) => c.type === 'image' && c.data).map((c) => ({ mime: c.mimeType || 'image/png', b64: c.data }));
    const out = (r.isError ? 'ERROR: ' : '') + (text || (images.length ? `(изображений: ${images.length})` : '(пустой ответ)'));
    return images.length ? { text: out, images } : out;
  }

  stop() { this.state = 'off'; killTree(this.proc, this.platform); for (const [, w] of this.pending) { clearTimeout(w.timer); w.reject(new Error('остановлено')); } this.pending.clear(); }
}

const sanitize = (s) => String(s).replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24) || 'srv';

class McpManager {
  constructor(registry, { onChange, makeServer } = {}) {
    this.registry = registry; this.onChange = onChange || (() => {}); this.makeServer = makeServer || ((cfg) => new McpServer(cfg));
    this.servers = new Map();   // id → { cfg, server, toolNames }
  }

  status() { return [...this.servers.values()].map(({ cfg, server }) => ({ id: cfg.id, name: cfg.name, state: server.state, error: server.error, tools: server.tools.length, toolNames: server.tools.map((t) => t.name) })); }

  _unregister(entry) {
    for (const n of entry.toolNames || []) { const i = this.registry.list.findIndex((t) => t.name === n); if (i >= 0) this.registry.list.splice(i, 1); }
    entry.toolNames = [];
  }

  async connect(cfg) {
    await this.disconnect(cfg.id);
    const server = cfg.url ? new (require('./mcphttp').makeHttp(McpServer))(cfg) : this.makeServer(cfg); const entry = { cfg, server, toolNames: [] };
    this.servers.set(cfg.id, entry); this.onChange();
    try {
      await server.start();
      const prefix = `mcp__${sanitize(cfg.name)}__`;
      for (const t of server.tools) {
        const name = (prefix + sanitize(t.name)).slice(0, 64);
        this.registry.list.push({
          name, category: 'mcp', danger: !cfg.trusted, description: `[MCP · ${cfg.name}] ${t.description || t.name}`.slice(0, 600),
          schema: t.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : { type: 'object', properties: {} },
          summarize: (a) => String(Object.values(a || {})[0] ?? '').replace(/\s+/g, ' ').slice(0, 80),
          preview: (a) => `Инструмент MCP «${t.name}» (сервер ${cfg.name}):\n${JSON.stringify(a, null, 2).slice(0, 1500)}`,
          run: (a, ctx) => server.call(t.name, a, 120000)
        });
        entry.toolNames.push(name);
      }
    } catch { /* состояние ошибки хранится в server */ }
    this.onChange();
    return server;
  }

  async disconnect(id) { const e = this.servers.get(id); if (!e) return; this._unregister(e); e.server.stop(); this.servers.delete(id); this.onChange(); }
  async connectAll(cfgs) { await Promise.allSettled(cfgs.filter((c) => c.enabled !== false).map((c) => this.connect(c))); }
  stopAll() { for (const id of [...this.servers.keys()]) this.disconnect(id); }
}

// Принимает конфиг «как в Claude Desktop»: { mcpServers: { имя: { command, args, env } } } или один сервер.
function parseMcpConfig(text) {
  let j; try { j = JSON.parse(text); } catch { throw new Error('это не JSON'); }
  const map = j.mcpServers || j.servers || (j.command ? { [j.name || 'server']: j } : null);
  if (!map || typeof map !== 'object') throw new Error('не найден раздел mcpServers');
  const out = [];
  for (const [name, c] of Object.entries(map)) {
    if (c && typeof c.url === 'string' && /^https?:\/\//i.test(c.url)) { out.push({ name, url: c.url, headers: c.headers && typeof c.headers === 'object' ? c.headers : {}, command: '', args: [], env: {} }); continue; }
    if (!c || typeof c.command !== 'string') continue;
    out.push({ name, command: c.command, args: Array.isArray(c.args) ? c.args.map(String) : [], env: c.env && typeof c.env === 'object' ? Object.fromEntries(Object.entries(c.env).map(([k, v]) => [k, String(v)])) : {} });
  }
  if (!out.length) throw new Error('в конфиге нет серверов с command');
  return out;
}

// Проверенные примеры (официальные пакеты): добавляются в один клик.
const MCP_CATALOG = [
  { id: 'playwright', name: 'playwright', title: 'Браузер (Playwright MCP, Microsoft)', desc: 'Управление настоящим браузером: страницы, клики, формы, скриншоты.', command: 'npx', args: ['-y', '@playwright/mcp@latest'], needs: 'Node.js' },
  { id: 'filesystem', name: 'filesystem', title: 'Файловый сервер (официальный)', desc: 'Чтение и запись файлов в выбранной папке. Укажите путь последним аргументом.', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', 'C:\\\\Users\\\\Public'], needs: 'Node.js' },
  { id: 'memory', name: 'memory', title: 'Граф памяти (официальный)', desc: 'Знания о людях, проектах и связях между ними.', command: 'npx', args: ['-y', '@modelcontextprotocol/server-memory'], needs: 'Node.js' }
];

module.exports = { killTree, McpServer, McpManager, parseMcpConfig, spawnSpec, MCP_CATALOG };
