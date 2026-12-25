'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { Store } = require('../src/core/store');
const os = require('os');

test('visi.bundle.js экспортирует VisiCore и все фигуры/эмоции', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/shared/visi.bundle.js'), 'utf8');
  const ctx = {
    console, Math, Date,
    performance: { now: () => 0 },
    setTimeout, clearTimeout,
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {}
  };
  vm.runInNewContext(code, ctx);
  assert.ok(ctx.VisiCore, 'VisiCore должен быть определён');
  assert.equal(ctx.VisiCore.FIGURE_NAMES.length, 7);
  assert.equal(ctx.VisiCore.HEAD_NAMES.length, 8);
  assert.equal(ctx.VisiCore.BODY_NAMES.length, 7);
  assert.equal(ctx.VisiCore.FEELING_NAMES.length, 11);

  const v = ctx.VisiCore.createVisi({ figure: 'visitor', restingMood: 'calm' });
  assert.equal(v.state.head, 'capsule');
  assert.equal(v.state.body, 'slight');
  v.work();
  assert.equal(v.state.activity, 'working');
  v.feel('delighted');
  assert.ok(v.state.feeling);
});

test('visi-ui.js нормализует настройки аватара с безопасными дефолтами', () => {
  global.window = {
    VisiCore: {
      FIGURE_NAMES: ['keeper', 'visitor', 'sprout', 'sentinel', 'lantern', 'flame', 'warden'],
      HEAD_NAMES: ['small', 'capsule', 'big', 'block', 'pebble', 'drop', 'dome', 'loaf'],
      BODY_NAMES: ['mountain', 'column', 'square', 'longneck', 'slight', 'shrug', 'taper'],
      FEELING_NAMES: ['calm', 'warm', 'curious', 'unsure', 'delighted', 'startled', 'angry', 'deflated', 'docile', 'disdainful', 'neutral']
    }
  };
  delete require.cache[require.resolve('../src/shared/visi-ui.js')];
  const VisiUI = require('../src/shared/visi-ui.js');
  const norm = VisiUI.normalizeAvatar({ figure: 'nonexistent', head: 'bad', expressiveness: 5, liveMode: 'orb', liveFraming: 'bust' });
  assert.equal(norm.figure, 'visitor');
  assert.equal(norm.head, '');
  assert.equal(norm.expressiveness, 1);
  assert.equal(norm.liveMode, 'orb');
  assert.equal(norm.liveFraming, 'bust');
  assert.equal(norm.enabled, true);
  delete global.window;
});

test('store сохраняет и сливает настройки avatar и extensions', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-av-'));
  const st = new Store(dir);
  const d = st.loadSettings();
  assert.equal(d.avatar.enabled, true);
  assert.equal(d.avatar.figure, 'visitor');
  assert.equal(d.avatar.liveMode, 'visi');
  assert.deepEqual(d.extensions, []);

  st.saveSettings({ ...d, avatar: { ...d.avatar, figure: 'lantern', liveMode: 'orb' }, extensions: [{ fullName: 'joshkim456/visi', url: 'https://github.com/joshkim456/visi', kind: 'avatar' }] });
  const reloaded = st.loadSettings();
  assert.equal(reloaded.avatar.figure, 'lantern');
  assert.equal(reloaded.avatar.liveMode, 'orb');
  assert.equal(reloaded.avatar.restingMood, 'calm'); // не потеряно при merge
  assert.equal(reloaded.extensions.length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});
