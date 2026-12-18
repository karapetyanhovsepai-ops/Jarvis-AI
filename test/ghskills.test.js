'use strict';
const test = require('node:test'); const assert = require('node:assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
const g = require('../src/core/ghskills');
test('parseUrl', () => {
  assert.deepEqual(g.parseUrl('https://github.com/a'), { owner: 'a', repo: '', ref: '', sub: '' });
  assert.deepEqual(g.parseUrl('a/b'), { owner: 'a', repo: 'b', ref: '', sub: '' });
  assert.deepEqual(g.parseUrl('https://github.com/a/b/tree/main/x/y'), { owner: 'a', repo: 'b', ref: 'main', sub: 'x/y' });
  assert.throws(() => g.parseUrl('https://evil.com/a/b'), /github/);
});
const tree = [{ type: 'blob', path: 'skills/pdf/SKILL.md', size: 5 }, { type: 'blob', path: 'skills/pdf/run.py', size: 5 }, { type: 'blob', path: 'README.md', size: 5 }];
const fake = async (url) => {
  if (url.includes('/git/trees/')) return { ok: true, status: 200, json: async () => ({ tree }) };
  if (url.endsWith('/repos/a/b')) return { ok: true, status: 200, json: async () => ({ default_branch: 'main' }) };
  if (url.includes('raw.githubusercontent')) return { ok: true, status: 200, arrayBuffer: async () => Buffer.from('x') };
  return { ok: false, status: 404 };
};
test('find + download', async () => {
  const items = await g.find('a/b', fake); assert.equal(items.length, 1); assert.equal(items[0].name, 'pdf');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-')); const d = await g.download(items[0], tmp, fake);
  assert.ok(fs.existsSync(path.join(d, 'SKILL.md')) && fs.existsSync(path.join(d, 'run.py')));
});
test('rate limit message', async () => { await assert.rejects(g.find('a/b', async () => ({ ok: false, status: 403 })), /Лимит/); });
