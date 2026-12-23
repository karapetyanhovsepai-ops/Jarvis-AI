'use strict';
const test = require('node:test'); const assert = require('node:assert'); const { rank, classify } = require('../src/core/router');
const mk = (id, presetId, models) => ({ id, presetId, name: id, apiKey: 'k', connected: true, models: models.map((m) => ({ id: m, check: { ok: true, tools: true, ms: 800 } })) });
test('авто-режим: модели разных провайдеров идут первыми, недавно загруженный провайдер уступает', () => {
  const s = { auto: { enabled: true }, providers: [mk('or', 'openrouter', ['a/llama-3.3-70b-instruct', 'b/qwen-72b', 'c/mistral-small']), mk('nv', 'nvidia', ['meta/llama-3.3-70b-instruct'])] };
  const t = classify('сравни два подхода к архитектуре и реализуй'), r = rank(s, t);
  assert.equal(new Set(r.slice(0, 2).map((x) => x.provider.id)).size, 2, 'в первых двух есть оба провайдера');
  const r2 = rank(s, t, { recent: { or: 9 } }); assert.equal(r2[0].provider.id, 'nv', 'загруженный OpenRouter уступает');
});
test('простой вопрос: локальная модель без инструментов допускается, для сложных задач — нет', () => {
  const local = { id: 'loc', presetId: 'llamacpp', name: 'Локальная', connected: true, localManaged: true, models: [{ id: 'qwen2.5-0.5b', check: { ok: true, tools: false, ms: 3000 } }] };
  const s = { auto: { enabled: true }, providers: [local, mk('or', 'openrouter', ['x/llama-3.1-8b-instruct'])] };
  assert.ok(rank(s, classify('привет, кто ты?')).some((x) => x.provider.id === 'loc'), 'для простого — есть локальная');
  assert.ok(!rank(s, classify('реализуй алгоритм сортировки и оптимизируй')).some((x) => x.provider.id === 'loc'), 'для сложного — нет');
});
