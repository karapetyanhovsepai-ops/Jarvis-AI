'use strict';
const test = require('node:test'); const assert = require('node:assert'); const q = require('../src/core/quota');
test('rate headers: OpenAI/Groq and Anthropic styles', () => {
  const h = new Map([['x-ratelimit-remaining-requests', '29'], ['x-ratelimit-limit-requests', '30'], ['x-ratelimit-remaining-tokens', '5000'], ['x-ratelimit-limit-tokens', '6000'], ['x-ratelimit-reset-requests', '2s']]);
  const r = q.parseRate(h); assert.equal(r.reqRem, 29); assert.equal(q.pct(r), 83); assert.match(q.rateText(r), /запросов: 29 из 30.*токенов: 5\.0k из 6\.0k.*2s/);
  assert.equal(q.parseRate(new Map([['anthropic-ratelimit-requests-remaining', '7'], ['anthropic-ratelimit-requests-limit', '50']])).reqLim, 50);
  assert.equal(q.parseRate(new Map()), null);
});
test('balances: OpenRouter and DeepSeek, others null', async () => {
  const mk = (json) => async () => ({ ok: true, json: async () => json });
  const or = await q.fetchBalance({ baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'k' }, mk({ data: { usage: 1.5, limit: 10, limit_remaining: 8.5, is_free_tier: false } }));
  assert.match(or.text, /осталось \$8\.50 из \$10\.00/); assert.equal(or.pct, 85);
  assert.match((await q.fetchBalance({ baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'k' }, mk({ data: { usage: 0.2, limit: null, is_free_tier: true } }))).text, /лимита нет.*бесплатный/);
  assert.match((await q.fetchBalance({ baseUrl: 'https://api.deepseek.com', apiKey: 'k' }, mk({ is_available: true, balance_infos: [{ currency: 'USD', total_balance: '3.20' }] }))).text, /3\.20 USD/);
  assert.equal(await q.fetchBalance({ baseUrl: 'https://api.groq.com/openai/v1', apiKey: 'k' }, mk({})), null);
  assert.equal(await q.fetchBalance({ baseUrl: 'https://openrouter.ai/api/v1', apiKey: '' }, mk({})), null);
});
