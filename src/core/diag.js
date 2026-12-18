'use strict';
// Самодиагностика: проверяет окружение, провайдеров, права и недавние ошибки, подсказывает, что исправить.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { byId } = require('./presets');

const ok = (id, title, detail = '', hint = '') => ({ id, title, status: 'ok', detail, hint });
const warn = (id, title, detail = '', hint = '') => ({ id, title, status: 'warn', detail, hint });
const fail = (id, title, detail = '', hint = '') => ({ id, title, status: 'fail', detail, hint });
const skip = (id, title, detail = '') => ({ id, title, status: 'skip', detail, hint: '' });

// ctx: { settings, platform, userData, workspace, run(cmd,args,{timeoutMs}) → {code,out,err}, listModels(provider) → {models,error}, fetchImpl, log, voiceInfo() }
async function runDiagnostics(ctx) {
  const out = []; const { settings, platform = process.platform } = ctx; const win = platform === 'win32';
  const guard = async (fn, id, title) => { try { out.push(await fn()); } catch (e) { out.push(fail(id, title, e.message)); } };

  out.push(ok('os', 'Система', `${os.type()} ${os.release()} · Node ${process.versions.node}${process.versions.electron ? ' · Electron ' + process.versions.electron : ''}`));

  await guard(async () => {
    const w = ctx.workspace;
    if (!w || !fs.existsSync(w)) return fail('workspace', 'Рабочая папка', `Папка не найдена: ${w}`, 'Выберите папку в Настройки → Безопасность.');
    const t = path.join(w, `.orbit-write-test-${Date.now()}`);
    try { fs.writeFileSync(t, 'x'); fs.unlinkSync(t); } catch (e) { return warn('workspace', 'Рабочая папка', `Нет права записи в ${w}: ${e.message}`, 'Выберите другую папку или переведите доступ в «только чтение».'); }
    return ok('workspace', 'Рабочая папка', `${w} — запись работает`);
  }, 'workspace', 'Рабочая папка');

  if (win) {
    await guard(async () => {
      const r = await ctx.run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion.ToString()'], { timeoutMs: 20000 });
      return r.code === 0 ? ok('powershell', 'PowerShell', `версия ${r.out.trim()}`) : fail('powershell', 'PowerShell', r.err || 'не запустился', 'Без PowerShell не работают команды и управление окнами.');
    }, 'powershell', 'PowerShell');
    await guard(async () => {
      const r = await ctx.run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "Add-Type -AssemblyName UIAutomationClient; 'ok'"], { timeoutMs: 25000 });
      return /ok/.test(r.out) ? ok('uia', 'Управление окнами (UI Automation)', 'доступно') : warn('uia', 'Управление окнами (UI Automation)', (r.err || r.out).trim().slice(0, 200), 'Инструменты ui_list / ui_click не заработают; остаются клавиши и мышь.');
    }, 'uia', 'UI Automation');
    await guard(async () => {
      const r = await ctx.run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)'], { timeoutMs: 20000 });
      const admin = /true/i.test(r.out);
      return ok('admin', 'Права администратора', admin ? 'приложение запущено от администратора' : `обычные права. Команды run_admin ${settings.allowAdmin ? 'включены и покажут окно UAC' : 'выключены (включаются в Безопасности)'}`);
    }, 'admin', 'Права администратора');
  } else out.push(skip('powershell', 'PowerShell и управление окнами', 'Проверяется только в Windows'));

  await guard(async () => {
    const r = await ctx.run('git', ['--version'], { timeoutMs: 10000 });
    return r.code === 0 ? ok('git', 'Git', r.out.trim()) : warn('git', 'Git', 'не найден', 'Нужен только для инструментов git_*. Установите Git for Windows.');
  }, 'git', 'Git');

  // провайдеры
  const providers = settings.providers || [];
  if (!providers.length) out.push(warn('providers', 'Провайдеры', 'не подключено ни одного', 'Настройки → Провайдеры.'));
  for (const p of providers) {
    await guard(async () => {
      const preset = byId(p.presetId) || {};
      if (preset.needsKey !== false && !p.apiKey) return fail(`prov-${p.id}`, `Провайдер «${p.name}»`, 'нет ключа', 'Вставьте ключ в настройках провайдера.');
      const r = await ctx.listModels(p);
      if (r.error) return fail(`prov-${p.id}`, `Провайдер «${p.name}»`, r.error, /401|403|key|ключ/i.test(r.error) ? 'Похоже, ключ неверный или истёк: получите новый.' : /Нет связи|ECONN|ENOTFOUND/i.test(r.error) ? (preset.startHint || (preset.probe ? 'Запустите программу (сервер не отвечает).' : 'Проверьте интернет и адрес (Base URL).')) : '');
      const checked = (p.models || []).filter((m) => m.check && m.check.ok).length;
      return ok(`prov-${p.id}`, `Провайдер «${p.name}»`, `связь есть, моделей: ${r.models.length}, проверено рабочих: ${checked}`, checked ? '' : 'Нажмите «Проверить все» у провайдера.');
    }, `prov-${p.id}`, `Провайдер «${p.name}»`);
  }
  const act = providers.find((p) => p.id === settings.activeProviderId);
  out.push(act && act.model ? ok('active', 'Активная модель', `${act.name} · ${act.model}`) : warn('active', 'Активная модель', 'не выбрана', 'Выберите модель в шапке окна.'));
  if (settings.auto && settings.auto.enabled) {
    const n = providers.filter((p) => p.autoInclude !== false).reduce((a, p) => a + (p.models || []).filter((m) => m.check && m.check.ok && m.check.tools).length, 0);
    out.push(n ? ok('auto', 'Авто-режим', `проверенных моделей с инструментами: ${n}`) : warn('auto', 'Авто-режим', 'нет проверенных моделей с инструментами', 'Откройте провайдера и нажмите «Проверить все».'));
  }
  if (ctx.voiceInfo) { const v = ctx.voiceInfo(); out.push(v.ok ? ok('voice', 'Голосовой ввод', `распознавание: ${v.provider}`) : warn('voice', 'Голосовой ввод', v.reason, 'Подключите Groq (бесплатно) или OpenAI.')); }

  await guard(async () => {
    const f = ctx.fetchImpl || fetch;
    const res = await f('https://www.gstatic.com/generate_204', { signal: AbortSignal.timeout(7000) });
    return res.status === 204 || res.ok ? ok('net', 'Интернет', 'доступен') : warn('net', 'Интернет', `ответ ${res.status}`);
  }, 'net', 'Интернет');
  if (ctx.orbitReachable) await guard(async () => (await ctx.orbitReachable()) ? ok('orbit', 'Jarvis Free', 'источники бесплатных моделей отвечают') : warn('orbit', 'Jarvis Free', 'источники не отвечают', 'Публичные сервисы бывают недоступны — подключите свой ключ.'), 'orbit', 'Jarvis Free');

  if (ctx.log) {
    const day = ctx.log.recent({ n: 200, sinceMs: Date.now() - 24 * 3600 * 1000, level: 'error' });
    out.push(day.length ? warn('errors', 'Ошибки за сутки', `${day.length}; последние: ${day.slice(-3).map((e) => `[${e.area}] ${e.msg.slice(0, 100)}`).join(' | ')}`, 'Подробности: Диагностика → «Открыть журнал».') : ok('errors', 'Ошибки за сутки', 'нет'));
  }
  return out;
}

const formatReport = (items) => items.map((i) => `${{ ok: '✔', warn: '⚠', fail: '✘', skip: '–' }[i.status]} ${i.title}: ${i.detail}${i.hint ? `\n    → ${i.hint}` : ''}`).join('\n');
module.exports = { runDiagnostics, formatReport };
