'use strict';
// Whisper на тишине и шуме иногда «дописывает» фразы из субтитров. Убираем их, чтобы в текст попадали только слова пользователя.
const PHRASES = [
  /субтитры\s+(сделал|создавал|подготовил|делал)\w*\s+[\w.]+/gi, /редактор\s+субтитров[^.!?\n]*/gi, /корректор\s+[а-яё.\s]{3,30}/gi,
  /продолжение\s+следует\.*/gi, /спасибо\s+за\s+(просмотр|внимание)[.!]*/gi, /подписывайтесь\s+на\s+(мой\s+)?канал[.!]*/gi, /до\s+новых\s+встреч[.!]*/gi,
  /thanks?\s+(you\s+)?for\s+watching[.!]*/gi, /subtitles?\s+by\s+[^.\n]*/gi, /please\s+subscribe[.!]*/gi, /amara\.org[^.\n]*/gi
];
function cleanTranscript(text) {
  let t = String(text || '');
  for (const re of PHRASES) t = t.replace(re, ' ');
  t = t.replace(/\s{2,}/g, ' ').trim();
  return /^[\s.,!?…\-–—]*$/.test(t) ? '' : t;
}
module.exports = { cleanTranscript };
