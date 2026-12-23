const test = require('node:test'), assert = require('node:assert/strict'), http = require('http');
const { McpManager, parseMcpConfig } = require('../src/core/mcp');
test('MCP по ссылке: ключ, SSE, вызов инструмента', async () => {
  const srv = http.createServer((q, res) => { let b = ''; q.on('data', (d) => (b += d)); q.on('end', () => {
    if (q.headers.authorization !== 'Bearer k') { res.statusCode = 401; return res.end(); }
    const m = JSON.parse(b); if (m.id === undefined) { res.statusCode = 202; return res.end(); }
    const result = m.method === 'tools/list' ? { tools: [{ name: 'hi' }] } : m.method === 'tools/call' ? { content: [{ type: 'text', text: 'ok' }] } : {};
    res.setHeader('content-type', 'text/event-stream'); res.end(`data: ${JSON.stringify({ jsonrpc: '2.0', id: m.id, result })}\n\n`); }); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const [c] = parseMcpConfig(JSON.stringify({ mcpServers: { a: { url: `http://127.0.0.1:${srv.address().port}`, headers: { Authorization: 'Bearer k' } } } }));
  const registry = { list: [] }, mgr = new McpManager(registry);
  await mgr.connect({ ...c, id: '1' });
  assert.equal(await registry.list[0].run({}), 'ok');
  mgr.stopAll(); srv.close();
});
