'use strict';
const test = require('node:test'); const assert = require('node:assert'); const { cleanTranscript: c } = require('../src/core/voice_clean');
test('галлюцинации Whisper убираются, слова пользователя остаются', () => {
  assert.equal(c('Открой блокнот. Субтитры сделал DimaTorzok'), 'Открой блокнот.');
  assert.equal(c('Продолжение следует...'), '');
  assert.equal(c('  Thanks for watching!  '), '');
  assert.equal(c('сделай скриншот экрана'), 'сделай скриншот экрана');
  assert.equal(c('Спасибо за просмотр, и ещё раз спасибо тебе'), ', и ещё раз спасибо тебе');
});
