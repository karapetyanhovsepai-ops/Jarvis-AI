'use strict';
// Минимальный MCP-сервер для проверок: initialize, tools/list, tools/call (echo, add, boom, pic), шум в stdout.
let buf = '';
const send = (o) => process.stdout.write(JSON.stringify(o) + '\n');
process.stdout.write('привет, я не JSON — шум в stdout\n');
const tools = [
  { name: 'echo', description: 'Returns the text', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } },
  { name: 'add', description: 'Adds a and b', inputSchema: { type: 'object', properties: { a: { type: 'number' }, b: { type: 'number' } } } },
  { name: 'boom', description: 'Always fails', inputSchema: { type: 'object', properties: {} } },
  { name: 'pic', description: 'Returns an image', inputSchema: { type: 'object', properties: {} } }
];
process.stdin.on('data', (d) => {
  buf += d.toString('utf8'); let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue;
    const m = JSON.parse(line);
    if (m.method === 'initialize') send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } } });
    else if (m.method === 'tools/list') send({ jsonrpc: '2.0', id: m.id, result: { tools } });
    else if (m.method === 'tools/call') {
      const { name, arguments: a } = m.params;
      if (name === 'echo') send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'echo: ' + a.text }] } });
      else if (name === 'add') send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: String(a.a + a.b) }] } });
      else if (name === 'pic') send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'image', data: 'QQ==', mimeType: 'image/png' }] } });
      else send({ jsonrpc: '2.0', id: m.id, result: { isError: true, content: [{ type: 'text', text: 'it broke' }] } });
    } else if (m.id !== undefined) send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'nope' } });
  }
});
