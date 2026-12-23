'use strict';
const test = require('node:test'); const assert = require('node:assert'); const { assessModel, recommend } = require('../src/core/pcinfo'); const { CATALOG } = require('../src/core/localmodel');
const old = { ramTotalGB: 4, ramFreeGB: 2.4, cores: 4, ghz: 2.66, cpu: { avx: false, avx2: false }, diskFreeGB: 120, gpu: { name: 'GeForce 210' } };
const modern = { ramTotalGB: 32, ramFreeGB: 24, cores: 12, ghz: 3.6, cpu: { avx: true, avx2: true }, diskFreeGB: 500, gpu: { name: 'RTX' } };
test('проверка ПК: старый ПК с 4 ГБ — тяжёлые модели не подходят, лёгкие да', () => {
  const by = Object.fromEntries(CATALOG.map((c) => [c.id, assessModel(c, old)]));
  assert.equal(by['qwen25-05b'].level, 'good'); assert.equal(by['qwen25-7b'].level, 'no'); assert.equal(by['qwen25-14b'].level, 'no');
  assert.match(by['qwen25-7b'].reason, /не хватит памяти/); assert.ok(by['qwen25-05b'].tps > by['qwen25-3b'].tps, 'меньшая модель быстрее');
  const rec = recommend(CATALOG, old); assert.ok(['qwen25-05b', 'llama32-1b', 'qwen25-15b'].includes(rec), 'рекомендация — из лёгких: ' + rec);
});
test('проверка ПК: мощный ПК — подходят все, рекомендуется самая умная быстрая', () => {
  assert.ok(CATALOG.every((c) => assessModel(c, modern).level !== 'no'));
  assert.ok(CATALOG.find((c) => c.id === recommend(CATALOG, modern)).params >= 7);
  assert.equal(assessModel(CATALOG[0], { ...old, diskFreeGB: 0.2 }).level, 'no');                     // нет места на диске
  assert.equal(assessModel(CATALOG[2], { ...old, ramFreeGB: 0.8 }).level, 'slow');                     // мало свободной памяти
});
