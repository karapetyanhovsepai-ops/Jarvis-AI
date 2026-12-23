'use strict';
const test = require('node:test'); const assert = require('node:assert'); const { Health, classify } = require('../src/core/health');
test('health: классификация ошибок и паузы моделей', () => {
  assert.equal(classify('HTTP 429: Rate limit exceeded'), 'limit'); assert.equal(classify('HTTP 402: insufficient credits'), 'quota');
  assert.equal(classify('You exceeded your current quota'), 'quota'); assert.equal(classify('HTTP 401 invalid api key'), 'auth');
  assert.equal(classify('HTTP 404 model does not exist'), 'missing'); assert.equal(classify('fetch failed'), 'server'); assert.equal(classify('странная ошибка'), 'other');
  let t = 1000; const h = new Health(() => t);
  h.record({ providerId: 'or', model: 'm1', ok: false, error: 'HTTP 429 rate limit, retry after 30s' });
  assert.ok(h.cooling('or', 'm1') && h.cooling('or', 'm1').until - t >= 30000 && !h.cooling('or', 'm2'), 'лимит одной модели не отключает соседей');
  t += 130000; assert.equal(h.cooling('or', 'm1'), null, 'после паузы модель снова доступна');
  for (const m of ['a', 'b', 'c']) h.record({ providerId: 'nv', model: m, ok: false, error: 'HTTP 429 too many requests' });
  assert.ok(h.cooling('nv', 'zzz'), 'три лимита подряд — пауза у провайдера целиком');
  h.record({ providerId: 'q', model: 'x', ok: false, error: 'HTTP 402 insufficient credits' }); assert.ok(h.cooling('q', 'x').until - t >= 3600e3, 'нет баланса — надолго');
  h.record({ providerId: 'q', model: 'y', ok: true, ms: 500 }); assert.equal(h.cooling('q', 'y'), null);
  assert.ok(h.snapshot().length >= 2);
});
