'use strict';
// MCP-сервер по ссылке: Streamable HTTP. Ключ передаётся в headers, ответ приходит JSON или SSE.
function makeHttp(Base) {
  return class extends Base {
    async start(timeoutMs = 60000) {
      this.state = 'starting'; this.error = ''; this.session = ''; this.ac = new AbortController();
      try {
        const r = await this.request('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'Jarvis', version: '1.6.4' } }, timeoutMs);
        this.version = r.protocolVersion;
        await this._post({ jsonrpc: '2.0', method: 'notifications/initialized' }, 15000);
        this.tools = await this._listTools(); this.state = 'ready'; return this;
      } catch (e) { this.state = 'error'; this.error = e.message; throw e; }
    }
    async _post(msg, timeoutMs) {
      const res = await fetch(this.cfg.url, { method: 'POST', signal: AbortSignal.any([this.ac.signal, AbortSignal.timeout(timeoutMs)]), body: JSON.stringify(msg),
        headers: { ...(this.cfg.headers || {}), 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(this.session ? { 'mcp-session-id': this.session } : {}), ...(this.version ? { 'mcp-protocol-version': this.version } : {}) } });
      if (res.status === 401 || res.status === 403) throw new Error('Сервер не принял ключ (нужен API-ключ в headers; вход через OAuth пока не поддерживается)');
      if (!res.ok) throw new Error(`Сервер ответил ${res.status}`);
      this.session = res.headers.get('mcp-session-id') || this.session;
      if (msg.id === undefined) { await res.body?.cancel(); return null; }
      if (!/event-stream/.test(res.headers.get('content-type') || '')) return res.json();
      let buf = ''; const dec = new TextDecoder();
      for await (const chunk of res.body) {                         // выходим, как только пришёл наш ответ: поток может не закрываться
        buf += dec.decode(chunk, { stream: true }); const events = buf.split(/\r?\n\r?\n/); buf = events.pop();
        for (const ev of events) {
          const data = ev.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n');
          try { const j = JSON.parse(data); if (j.id === msg.id) return j; } catch { /* не JSON */ }
        }
      }
      throw new Error('Сервер закрыл поток без ответа');
    }
    async request(method, params, timeoutMs = 120000) {
      this.seq = (this.seq || 0) + 1;
      const j = await this._post({ jsonrpc: '2.0', id: this.seq, method, params }, timeoutMs);
      if (j.error) throw new Error(j.error.message || 'ошибка MCP');
      return j.result || {};
    }
    stop() { this.state = 'off'; this.ac?.abort(); }
  };
}
module.exports = { makeHttp };
