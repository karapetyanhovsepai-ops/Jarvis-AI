'use strict';
// Имитация OpenAI-совместимого и Anthropic API для проверок без интернета.
const http = require('http');

function readBody(req) {
  return new Promise((r) => {
    let b = ''; req.on('data', (d) => (b += d.toString('latin1')));
    req.on('end', () => {
      if ((req.headers['content-type'] || '').startsWith('multipart')) return r({ __raw: b });
      r(b ? JSON.parse(Buffer.from(b, 'latin1').toString('utf8')) : {});
    });
  });
}
const sseSend = (res, obj) => res.write(`data: ${typeof obj === 'string' ? obj : JSON.stringify(obj)}\n\n`);
const oaChunk = (delta) => ({ choices: [{ index: 0, delta }] });

function createMock() {
  const mockState = { flakyLimit: 2 };
  const seen = []; const orbit = { down: false, order: [], sizes: [] }; const hits = {};
  // Имитация Supabase (Auth + PostgREST с политикой «только своя строка»).
  const supa = { users: new Map(), tokens: new Map(), refresh: new Map(), vaults: new Map(), confirm: false, n: 0 };
  const newSession = (u) => { const a = 'at-' + (++supa.n), r = 'rt-' + supa.n; supa.tokens.set(a, u.id); supa.refresh.set(r, u.id); return { access_token: a, refresh_token: r, expires_in: 3600, user: { id: u.id, email: u.email } }; };   // все запросы к chat/messages
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const body = await readBody(req);
    const json = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };

    if (url.pathname === '/v1/models' && req.headers['x-api-key']) {
      if (req.headers['x-api-key'] !== 'sk-ant-good') return json(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
      return json(200, { data: [{ id: 'claude-tool', display_name: 'Claude Tool' }, { id: 'claude-other', display_name: 'Claude Other' }] });
    }
    if (url.pathname.startsWith('/auth/v1/') || url.pathname === '/rest/v1/vaults') {
      if (req.headers.apikey !== 'anon-key') return json(401, { message: 'No API key found in request' });
      if (url.pathname === '/auth/v1/signup') {
        if (supa.users.has(body.email)) return json(422, { msg: 'User already registered' });
        const u = { id: 'u-' + supa.users.size, email: body.email, password: body.password }; supa.users.set(u.email, u);
        return json(200, supa.confirm ? { id: u.id, email: u.email } : newSession(u));
      }
      if (url.pathname === '/auth/v1/token') {
        if (url.searchParams.get('grant_type') === 'refresh_token') { const id = supa.refresh.get(body.refresh_token); const u = id && [...supa.users.values()].find((x) => x.id === id); return u ? json(200, newSession(u)) : json(400, { error_description: 'Invalid Refresh Token' }); }
        const u = supa.users.get(body.email);
        return u && u.password === body.password ? json(200, newSession(u)) : json(400, { error_description: 'Invalid login credentials' });
      }
      const uid = supa.tokens.get((req.headers.authorization || '').replace('Bearer ', ''));
      if (!uid) return json(401, { message: 'JWT expired or invalid' });
      if (req.method === 'GET') { const want = (url.searchParams.get('user_id') || '').replace('eq.', ''); const row = supa.vaults.get(want); return json(200, row && want === uid ? [row] : []); }
      if (body.user_id !== uid) return json(403, { message: 'new row violates row-level security policy for table "vaults"' });
      supa.vaults.set(uid, body); res.writeHead(201); return res.end();
    }
    if (url.pathname === '/zenmock/models') {
      if (req.headers.authorization !== 'Bearer public') return json(401, { error: { message: 'no public key' } });
      return json(200, { data: [{ id: 'paid-model' }, { id: 'nemotron-free' }, { id: 'broken-free' }] });
    }
    if (url.pathname === '/zenmock/chat/completions') {
      seen.push({ zen: true, auth: req.headers.authorization, model: body.model, size: JSON.stringify(body).length });
      if (req.headers.authorization !== 'Bearer public') return json(401, { error: { message: 'no public key' } });
      if (body.model === 'broken-free') return json(429, { error: { message: 'rate limited' } });
      return json(200, { choices: [{ message: { role: 'assistant', content: 'zen-ok:' + body.model } }] });
    }
    if (url.pathname === '/orbit/models') return json(200, [{ name: 'bad-persona', tools: false }, { name: 'flaky' }, { name: 'openai' }, { name: 'mistral' }]);
    if (url.pathname === '/orbit/openai/chat/completions') {
      seen.push(body); orbit.order.push(body.model); orbit.sizes.push(JSON.stringify(body).length);
      if (JSON.stringify(body).length > 16000) return json(413, { error: { message: 'Prompt too long for the free Classic API: 16,000 characters max' } });
      if (orbit.down) return json(503, { error: { message: 'queue full' } });
      if (orbit.hang && body.model === 'openai') { res.writeHead(200, { 'content-type': 'text/event-stream' }); return; }
      if (body.model === 'openai') return json(500, { error: { message: 'upstream error' } });
      if (body.model !== 'mistral') return json(404, { error: { message: 'model not found' } });
      if (!body.stream) {
        return json(200, { choices: [{ message: body.tools
          ? { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'ping', arguments: '{}' } }] }
          : { role: 'assistant', content: 'orbit-ok:mistral' } }] });
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const last = body.messages[body.messages.length - 1];
      if (body.tools && last.role === 'user' && /list/.test(last.content || '')) sseSend(res, oaChunk({ tool_calls: [{ index: 0, id: 'oc1', type: 'function', function: { name: 'list_dir', arguments: '{"path":"."}' } }] }));
      else sseSend(res, oaChunk({ content: 'orbit-ok:mistral' }));
      sseSend(res, '[DONE]'); return res.end();
    }
    if (url.pathname === '/v1/audio/transcriptions') {
      seen.push({ audio: true, auth: req.headers.authorization, raw: body.__raw || '' });
      if (req.headers.authorization !== 'Bearer good') return json(401, { error: { message: 'bad key' } });
      return json(200, { text: ' привет, это голос ' });
    }
    if (url.pathname === '/v1/models') {
      if (!['Bearer good', 'Bearer good2', 'Bearer limited'].includes(req.headers.authorization)) return json(401, { error: { message: 'Incorrect API key provided' } });
      return json(200, { data: [
        { id: 'text-model' }, { id: 'tool-model', supported_parameters: ['tools'] }, { id: 'notools-model' },
        { id: 'broken' }, { id: 'meta/free-one:free', pricing: { prompt: '0', completion: '0' } }, { id: 'models/gemini-x' }
      ] });
    }
    if (url.pathname === '/v1/chat/completions') {
      seen.push(body);
      const m = body.model;
      if (req.headers.authorization === 'Bearer limited') return json(429, { error: { message: 'Rate limit exceeded: free-models-per-day' } });
      if (m === 'hang') { res.writeHead(200, { 'content-type': 'text/event-stream' }); return; }
      if (m === 'loop-model') {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        sseSend(res, oaChunk({ tool_calls: [{ index: 0, id: 'call_' + seen.length, type: 'function', function: { name: 'list_dir', arguments: '{"path":"."}' } }] }));
        sseSend(res, '[DONE]'); return res.end();
      }
      hits[m] = (hits[m] || 0) + 1;
      if (m === 'always413') return json(413, { error: { message: 'Prompt too long' } });
      if (m === 'toolong' && JSON.stringify(body).length > 9000) return json(413, { error: { message: 'Prompt too long for this model' } });
      if (m === 'flaky429' && hits[m] <= mockState.flakyLimit) return json(429, { error: { message: 'Rate limit exceeded' } });
      if (m === 'broken') return json(404, { error: { message: 'The model `broken` does not exist' } });
      if (m === 'notools-model' && body.tools) return json(400, { error: { message: 'tools are not supported by this model' } });
      if (m === 'notools-model' || !body.stream) {
        const wantsTool = body.tools && m === 'tool-model';
        return json(200, { choices: [{ message: wantsTool
          ? { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'ping', arguments: '{}' } }] }
          : { role: 'assistant', content: 'ok' } }] });
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const last = body.messages[body.messages.length - 1];
      if (/^(gpt-5-mini|gemini-2\.5-flash|o3-mini)$/.test(m)) { /* обычный ответ */ }
      if (m === 'text-model' || /^(gpt-5-mini|gemini-2\.5-flash|o3-mini)$/.test(m) || m === 'toolong' || m === 'always413' || m === 'flaky429') { sseSend(res, oaChunk({ content: 'Привет, ' })); sseSend(res, oaChunk({ content: 'мир' })); }
      else if (last.role === 'tool' || (last.role === 'user' && Array.isArray(last.content))) {
        const toolMsg = body.messages.filter((x) => x.role === 'tool').pop();
        sseSend(res, oaChunk({ content: 'Готово: ' + String(toolMsg?.content || '').slice(0, 30).replace(/\n/g, ' ') }));
      } else {
        const t = last.content || ''; let name = 'list_dir', args = '{"path":"."}'; let rv;
        if (/spawn/.test(t)) { name = 'spawn_agents'; args = JSON.stringify({ agents: [{ name: 'A', role: 'r', task: 'part A list' }, { name: 'B', task: 'part B list' }] }); }
        else if (/write/.test(t)) { name = 'write_file'; args = '{"path":"out/hello.txt","content":"hi"}'; }
        else if (/open/.test(t)) { name = 'open_app'; args = '{"name":"Test"}'; }
        else if (/ask/.test(t)) { name = 'ask_user'; args = '{"question":"Какой браузер?","options":["Opera","Chrome"]}'; }
        else if (/mcp/.test(t)) { name = 'mcp__fake__echo'; args = '{"text":"hi"}'; }
        else if ((rv = /revert (\w+)/.exec(t))) { name = 'settings_revert'; args = JSON.stringify({ id: rv[1] }); }
        else if (/settings/.test(t)) { name = 'settings_change'; args = '{"patch":{"language":"ru","accent":"blue"}}'; }
        else if (/audit/.test(t)) { name = 'settings_audit'; args = '{}'; }
        sseSend(res, oaChunk({ content: 'Смотрю. ' }));
        sseSend(res, oaChunk({ tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name, arguments: '' } }] }));
        sseSend(res, oaChunk({ tool_calls: [{ index: 0, function: { arguments: args.slice(0, 8) } }] }));
        sseSend(res, oaChunk({ tool_calls: [{ index: 0, function: { arguments: args.slice(8) } }] }));
      }
      sseSend(res, '[DONE]'); return res.end();
    }
    if (url.pathname === '/v1/messages') {
      seen.push(body);
      if (req.headers['x-api-key'] !== 'sk-ant-good') return json(401, { type: 'error', error: { message: 'invalid x-api-key' } });
      if (!body.stream) return json(200, { content: [{ type: 'text', text: 'ok' }] });
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const last = body.messages[body.messages.length - 1];
      const ev = (o) => res.write(`event: ${o.type}\ndata: ${JSON.stringify(o)}\n\n`);
      if (last.role === 'user' && last.content.some((b) => b.type === 'tool_result')) {
        ev({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
        ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Claude: готово' } });
      } else {
        ev({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
        ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Смотрю.' } });
        ev({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_1', name: 'list_dir', input: {} } });
        ev({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"pa' } });
        ev({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: 'th":"."}' } });
      }
      ev({ type: 'message_stop' }); return res.end();
    }
    if (url.pathname === '/api/v1/auth/keys') {
      if (body.code === 'good-code' && body.code_verifier) return json(200, { key: 'sk-or-v1-' + 'a'.repeat(30) });
      return json(400, { error: { message: 'bad code' } });
    }
    json(404, { error: { message: 'not found ' + url.pathname } });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    server, seen, orbit, hits, supa, state: mockState, url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections?.(); server.close(); }
  })));
}
module.exports = { createMock };
