'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const repokit = require('../src/core/repokit');

test('parseRepo разбирает owner/repo и полную ссылку GitHub', () => {
  assert.deepEqual(repokit.parseRepo('joshkim456/visi'), { owner: 'joshkim456', repo: 'visi', ref: '', sub: '' });
  assert.deepEqual(repokit.parseRepo('https://github.com/joshkim456/visi.git'), { owner: 'joshkim456', repo: 'visi', ref: '', sub: '' });
  assert.throws(() => repokit.parseRepo('https://github.com/joshkim456'));
  assert.throws(() => repokit.parseRepo('https://example.com/a/b'));
});

test('classifyRepo определяет аватар, навык SKILL.md и MCP-сервер', () => {
  const visi = repokit.classifyRepo({
    meta: { name: 'visi', description: 'A face for your agent with WebGL expressions', topics: ['avatar', 'webgl'], license: { spdx_id: 'MIT' } },
    tree: [{ type: 'blob', path: 'src/core/shader/shader.ts' }, { type: 'blob', path: 'src/core/render.ts' }],
    pkg: { name: 'visi-react', peerDependencies: { react: '^19' } },
    readme: '# visi'
  });
  assert.ok(visi.kinds.includes('avatar'));
  assert.equal(visi.permissive, true);
  assert.equal(visi.recommendedAction, 'integrate-avatar');

  const skillRepo = repokit.classifyRepo({
    meta: { name: 'my-skills', license: { spdx_id: 'Apache-2.0' } },
    tree: [{ type: 'blob', path: 'pdf/SKILL.md' }, { type: 'blob', path: 'git/SKILL.md' }]
  });
  assert.equal(skillRepo.primaryKind, 'skill');
  assert.deepEqual(skillRepo.skills, ['pdf', 'git']);

  const mcpRepo = repokit.classifyRepo({
    meta: { name: 'cool-mcp', description: 'MCP server for notes' },
    tree: [{ type: 'blob', path: 'index.js' }],
    pkg: { name: '@demo/cool-mcp', dependencies: { '@modelcontextprotocol/sdk': '^1.0.0' } }
  });
  assert.ok(mcpRepo.kinds.includes('mcp'));
  assert.equal(mcpRepo.recommendedAction, 'configure-mcp');
});

test('inspectRepo и buildAgentPrompt работают с моком fetch', async () => {
  const fakeFetch = async (url) => {
    if (url.endsWith('/repos/joshkim456/visi')) {
      return { ok: true, status: 200, json: async () => ({ full_name: 'joshkim456/visi', html_url: 'https://github.com/joshkim456/visi', default_branch: 'main', description: 'A face for your agent', stargazers_count: 375, language: 'TypeScript', license: { spdx_id: 'MIT' }, topics: ['avatar'] }) };
    }
    if (url.includes('/git/trees/')) {
      return { ok: true, status: 200, json: async () => ({ tree: [{ type: 'blob', path: 'package.json' }, { type: 'blob', path: 'README.md' }, { type: 'blob', path: 'src/core/shader/shader.ts' }] }) };
    }
    if (url.endsWith('/package.json')) return { ok: true, text: async () => JSON.stringify({ name: 'visi-react', version: '0.3.0', license: 'MIT', peerDependencies: { react: '^19' } }) };
    if (url.endsWith('/README.md')) return { ok: true, text: async () => '# visi\nAvatar for agents' };
    return { ok: false, status: 404 };
  };
  const info = await repokit.inspectRepo('joshkim456/visi', fakeFetch);
  assert.equal(info.ok, true);
  assert.equal(info.fullName, 'joshkim456/visi');
  assert.ok(info.analysis.kinds.includes('avatar'));

  const prompt = repokit.buildAgentPrompt(info, { goal: 'добавить кружок в Live-режим' });
  assert.match(prompt, /https:\/\/github\.com\/joshkim456\/visi/);
  assert.match(prompt, /inspect_github_repo/);
  assert.match(prompt, /settings_change/);
  assert.match(prompt, /добавить кружок в Live-режим/);
  assert.match(prompt, /avatar\.\*/);
});

test('repoTools возвращает inspect_github_repo и install_github_skills', async () => {
  let called = '';
  const [insp, inst] = repokit.repoTools({
    inspect: async (u) => { called = u; return { fullName: 'a/b', url: 'https://github.com/a/b', description: 'd', stars: 1, language: 'JS', topFiles: [], readme: 'hi', analysis: { license: 'MIT', kinds: ['skill'], skills: ['demo'], hints: ['h'] } }; },
    installSkills: async () => ({ ok: true, added: 1, names: ['demo'], errors: [] })
  });
  assert.equal(insp.name, 'inspect_github_repo');
  assert.equal(insp.danger, false);
  const out = JSON.parse(await insp.run({ url: 'a/b' }));
  assert.equal(called, 'a/b');
  assert.equal(out.fullName, 'a/b');

  assert.equal(inst.name, 'install_github_skills');
  assert.equal(inst.danger, true);
  assert.match(await inst.run({ url: 'a/b' }), /Installed 1 skill/);
});
