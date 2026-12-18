'use strict';
const test = require('node:test'); const assert = require('node:assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
const AdmZip = require('adm-zip'); const { extractSkills } = require('../src/core/zipskills');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'zs-'));
test('zip with several skills, nested under a root folder', async () => {
  const z = new AdmZip(); z.addFile('repo-main/skills/a/SKILL.md', Buffer.from('---\nname: a\n---\nx')); z.addFile('repo-main/skills/b/SKILL.md', Buffer.from('b')); z.addFile('repo-main/skills/b/x.py', Buffer.from('1'));
  const d = await extractSkills(z.toBuffer(), tmp()); assert.equal(d.length, 2); assert.ok(d.every((x) => fs.existsSync(path.join(x, 'SKILL.md'))));
});
test('SKILL.md in archive root takes the given name', async () => {
  const z = new AdmZip(); z.addFile('SKILL.md', Buffer.from('x')); const d = await extractSkills(z.toBuffer(), tmp(), 'my-skill');
  assert.equal(path.basename(d[0]), 'my-skill');
});
test('no SKILL.md → error; ../ entries do not escape', async () => {
  const base = tmp(); const z = new AdmZip(); z.addFile('readme.txt', Buffer.from('x')); await assert.rejects(extractSkills(z.toBuffer(), base), /SKILL\.md/);
  const e = new AdmZip(); e.addFile('../evil.txt', Buffer.from('x')); e.addFile('s/SKILL.md', Buffer.from('x')); await extractSkills(e.toBuffer(), base);
  assert.ok(!fs.existsSync(path.join(path.dirname(base), 'evil.txt')));
});
