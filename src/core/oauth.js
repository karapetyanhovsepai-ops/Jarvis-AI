'use strict';
const http = require('http');
const crypto = require('crypto');

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const PAGE = (ok, msg) => `<!doctype html><meta charset="utf-8"><title>Jarvis</title>
<body style="margin:0;height:100vh;display:grid;place-items:center;background:#11131a;color:#f3f4fa;font:16px system-ui,sans-serif">
<div style="text-align:center"><div style="font-size:42px;color:${ok ? '#a88bff' : '#f06a6a'}">${ok ? '✦' : '✕'}</div>
<h2 style="margin:12px 0 6px">${ok ? 'Готово' : 'Не получилось'}</h2><p style="color:#9398a8">${msg}</p></div></body>`;

/**
 * Вход в OpenRouter через браузер (OAuth PKCE): браузер открывает страницу
 * авторизации, возвращает code на локальный адрес, приложение меняет его на API-ключ.
 */
async function loginOpenRouter({ openExternal, signal, timeoutMs = 300000, base = 'https://openrouter.ai', fetchImpl = fetch }) {
  const verifier = b64url(crypto.randomBytes(32));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());

  return new Promise((resolve, reject) => {
    let finished = false;
    const server = http.createServer(async (req, res) => {
      const u = new URL(req.url, 'http://localhost');
      if (u.pathname !== '/callback') { res.writeHead(404).end(); return; }
      const code = u.searchParams.get('code');
      res.setHeader('content-type', 'text/html; charset=utf-8');
      if (!code) { res.end(PAGE(false, 'Браузер не вернул код авторизации.')); return done(new Error('Авторизация отменена')); }
      try {
        const r = await fetchImpl(`${base}/api/v1/auth/keys`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: 'S256' })
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.key) throw new Error(j.error?.message || `HTTP ${r.status}`);
        res.end(PAGE(true, 'Ключ получен. Можно закрыть вкладку и вернуться в Jarvis.'));
        done(null, j.key);
      } catch (e) {
        res.end(PAGE(false, 'Не удалось получить ключ: ' + e.message));
        done(e);
      }
    });
    const timer = setTimeout(() => done(new Error('Время ожидания входа истекло')), timeoutMs);
    const onAbort = () => done(new Error('Вход отменён'));
    signal?.addEventListener('abort', onAbort);

    function done(err, key) {
      if (finished) return; finished = true;
      clearTimeout(timer); signal?.removeEventListener('abort', onAbort);
      server.close(); server.closeAllConnections?.();
      err ? reject(err) : resolve({ key });
    }

    server.on('error', done);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      const url = `${base}/auth?callback_url=${encodeURIComponent(`http://localhost:${port}/callback`)}&code_challenge=${challenge}&code_challenge_method=S256`;
      Promise.resolve(openExternal(url)).catch(done);
    });
  });
}

module.exports = { loginOpenRouter };
