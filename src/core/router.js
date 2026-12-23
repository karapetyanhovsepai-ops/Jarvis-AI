'use strict';
// Авто-режим: по тексту задачи определяем «вес» и подбираем из проверенных рабочих моделей
// (с инструментами) самую подходящую. Без дополнительных запросов к LLM: решение мгновенное и объяснимое.
const { byId } = require('./presets');

const TINY = /nano|lite|instant|tiny|gemma|phi-?\d|(^|[^\d.])(1|3|7|8|9)b\b|-(1|3|7|8|9)b\b|\b(1|3|7|8|9)b-/i;
const MID = /mini|flash|haiku|small|70b|72b|scout|medium|deepseek-chat|command-r(?!-plus)|nemo|turbo|versatile/i;
const STRONG = /opus|sonnet|gpt-5|gpt-4\.1|gpt-4o|\bo[134]\b|o[134]-|gemini-[\d.]+-pro|\bpro\b|grok-[34]|mistral-large|command-r-plus|405b|maverick|r1|reasoner|kimi|glm-4\.[5-9]|120b|235b|qwen.*max|qwen.*plus/i;
const VISION = /gpt-4o|gpt-4\.1|gpt-5|claude|gemini|llava|vision|pixtral|-vl|grok.*vision|llama-4/i;

// 1 — лёгкая, 2 — средняя, 3 — сильная
function power(id) {
  if (TINY.test(id) && !/70b|72b/.test(id)) return 1;
  if (MID.test(id)) return 2;
  if (STRONG.test(id)) return 3;
  return 2;
}

function classify(text, { hasImages = false } = {}) {
  const t = String(text || '').toLowerCase();
  const len = t.length;
  const heavy = /рефактор|архитектур|проанализир|анализ|исследуй|оптимиз|отлад|баг|debug|refactor|implement|реализуй|напиши (программ|приложени|скрипт|код|модул|класс)|миграци|migrat|сравни|стратег|разработ|безопасност|security|сложн|алгоритм|по шагам|подробн/.test(t);
  const normal = /git|коммит|запусти|команд|powershell|установи|npm|pip|файл|папк|найди|создай|измени|исправь|добавь/.test(t);
  const light = len < 90 && !heavy && !normal && /переведи|translate|что такое|кратко|привет|спасибо|сколько|какой|кто |почему|объясни|перефраз|опечатк|\?$/.test(t);
  const gui = /скриншот|снимок экрана|что на экране|посмотри на экран|screenshot/.test(t);
  let tier = 'normal', reason = 'обычная задача';
  if (heavy || len > 700) { tier = 'heavy'; reason = 'сложная задача'; }
  else if (light) { tier = 'light'; reason = 'простой вопрос'; }
  if (gui) reason += ', нужен экран';
  if (hasImages) reason += ', есть изображение';
  return { tier, needsVision: gui || hasImages, reason };
}

// Короткая одношаговая команда вроде «открой Opera GX» / «zakroi opera»: после неё модель не нужна.
function isSimpleCommand(text) {
  const t = String(text || '').trim().toLowerCase();
  if (!t || t.length > 60 || /[,.;:\n]/.test(t)) return false;
  if (!/^(otkr|zakr|zapus|открой|открыт|запуст|закро|закры|open|launch|start|close|quit)/.test(t)) return false;
  return !/(^|\s)(и|затем|потом|после|then|and|after|zatem|potom|posle|i|a)(\s|$)/.test(t) && !/(найди|поищи|напиши|создай|введи|нажми|find|type|search|write|naidi|poishi|napishi|sozdai)/.test(t);
}

function costClass(provider, model) {
  const preset = byId(provider.presetId) || {};
  if (model.free || preset.needsKey === false) return 0;   // бесплатная модель или локальная
  if (preset.free) return 1;                                // провайдер с бесплатным тарифом
  return 2;
}

// Возвращает кандидатов по убыванию пригодности: [{ provider, model, score, reason }]
function rank(settings, task, opts = {}) {
  const recent = opts.recent || {}, health = opts.health || null, includeCooling = !!opts.includeCooling;                        // сколько запросов к провайдеру было недавно (для равномерной загрузки)
  const prefer = settings.auto?.prefer || 'balanced';
  const want = { light: 1, normal: 2, heavy: 3 }[task.tier] || 2;
  const out = [];
  for (const p of settings.providers || []) {
    if (p.autoInclude === false || p.connected === false) continue;
    const preset = byId(p.presetId) || {};
    if (preset.needsKey !== false && !p.apiKey && !p.hasKey) continue;
    // Встроенный Jarvis Free — для самых простых задач и как запасной вариант (его добавляет main).
    // Для обычных и сложных задач выбираем настоящие модели.
    if (p.presetId === 'orbit' && !(task.tier === 'light' && settings.auto?.orbitForSimple)) continue;
    for (const m of p.models || []) {
      if (!m.check || !m.check.ok) continue;
      const cool = health && health.cooling(p.id, m.id); if (cool && !includeCooling) continue;     // лимит исчерпан — пока не трогаем
      if (!m.check.tools && !(task.tier === 'light' || p.localManaged)) continue;       // модели без инструментов годятся для простых вопросов
      if (p.localManaged && task.tier !== 'light' && !((p.localParams || 1) >= 3 && task.tier === 'medium')) continue;                               // встроенная локальная модель — только для простого
      const pw = p.presetId === 'orbit' ? 1 : (preset.gateway && m.combo) ? 3 : power(m.id), cost = costClass(p, m);   // «orbit» — лёгкая бесплатная модель
      let score;
      if (prefer === 'quality') score = pw >= want ? pw * 3 : -(want - pw) * 10;
      else {
        score = -Math.abs(pw - want) * 10 - (pw < want ? 4 : 0);
        score += (2 - cost) * (prefer === 'free' ? 6 : 2);
      }
      if (p.presetId === 'orbit' && prefer !== 'quality') score += 8;   // простое — экономим лимиты платных
      if (p.localManaged && prefer !== 'quality') score += 6;                                // лёгкое — локально, экономим лимиты
      if (!m.check.tools && task.tier === 'light') score -= 3;
      if (task.needsVision) score += VISION.test(m.id) ? 15 : -20;
      score -= Math.min(9, (recent[p.id] || 0) * 1.5);
      let why = '';
      if (health) {                                                                          // умный подбор: остатки лимитов, ошибки, надёжность
        const hr = health.headroom ? health.headroom(p.id) : 1;
        score += (hr - 0.5) * (task.tier === 'heavy' ? 4 : 12); if (hr < 0.12) score -= 25;
        if (hr < 0.99) why = `свободно ≈${Math.round(hr * 100)}%`;
        score += (health.okRate(p.id, m.id) - 0.85) * 12;
        if (cool) { score -= 60; why = 'пауза: пробуем как последний шанс'; }
      }                                         // недавно часто использовали — даём шанс другим
      score -= Math.min(10, (m.check.ms || 1000) / 500);
      out.push({ provider: p, model: m.id, score, power: pw, cost, why });
    }
  }
  out.sort((a, b) => b.score - a.score || a.model.localeCompare(b.model));
  // Лучшие модели разных провайдеров идут первыми: и выбор разнообразнее, и запасные варианты при сбое — из других сервисов
  if (!out.length && health && !includeCooling) return rank(settings, task, { ...opts, includeCooling: true });       // всё на паузе — не оставляем без ответа
  const firstOf = new Set(), lead = [], rest = [];
  for (const c of out) (firstOf.has(c.provider.id) ? rest : (firstOf.add(c.provider.id), lead)).push(c);
  return [...lead, ...rest];
}

module.exports = { power, classify, rank, costClass, isSimpleCommand, VISION };
