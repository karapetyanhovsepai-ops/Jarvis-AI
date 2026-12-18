'use strict';
const test = require('node:test'); const assert = require('node:assert'); const s = require('../src/core/scheduler');
test('расписание: один раз, каждый день с днями недели, интервал', () => {
  const base = new Date(2026, 11, 17, 10, 0, 0).getTime();                      // чт 17.12.2026 10:00
  assert.equal(s.nextRun({ when: { type: 'once', at: base + 3600e3 } }, base), base + 3600e3);
  assert.equal(s.nextRun({ when: { type: 'once', at: base - 1 } }, base), null);
  const d = new Date(s.nextRun({ when: { type: 'daily', time: '17:00', days: [] } }, base)); assert.equal(d.getHours(), 17); assert.equal(d.getDate(), 17);
  const sat = new Date(s.nextRun({ when: { type: 'daily', time: '09:00', days: [6] } }, base)); assert.equal(sat.getDay(), 6); assert.equal(sat.getHours(), 9);
  assert.equal(s.nextRun({ when: { type: 'interval', minutes: 30 }, lastRun: 0 }, base), base + 30 * 60000);
  assert.equal(s.isDue({ enabled: true, next: base - 5 }, base), true); assert.equal(s.isDue({ enabled: false, next: base - 5 }, base), false);
  assert.match(s.describe({ when: { type: 'daily', time: '17:00', days: [1, 3] } }), /17:00 · пн, ср/);
  assert.equal(new Date(s.parseAt('2026-12-17 17:30')).getMinutes(), 30); assert.equal(s.parseAt('мусор'), null);
});
