'use strict';
const { chat } = require('./providers');
const { workspaceRoot } = require('./tools');
const { VISION } = require('./router');
const { fitHistory, charSize } = require('./context');

// Нужен ли модели «глаз»: по имени. Скриншоты показываем только таким моделям.
const canSee = (modelId) => VISION.test(modelId || '');
const NEEDS_VISION = new Set(['screenshot', 'click_at']);

// Ошибки, при которых имеет смысл попробовать другой аккаунт или модель.
const FAILOVER = /\b(401|402|403|404|408|409|413|425|429|5\d\d)\b|rate.?limit|quota|insufficient|exceeded|overloaded|credit|billing|not found|does not exist|no endpoints|unavailable|capacity|too long|too large|context.?(length|window)|maximum context|token limit|Нет связи|не отвечает|недоступен|timed? ?out/i;
const TOO_LONG = /\b413\b|too long|too large|context.?(length|window)|maximum context|token limit|exceeds/i;
const TRANSIENT = /\b(408|425|429|5\d\d)\b|rate.?limit|overload|capacity|queue|Нет связи|не отвечает|недоступен|timed? ?out/i;
const isFailoverError = (e) => FAILOVER.test(String(e || ''));

const FAST_END = new Set(['open_app', 'close_app', 'open_url']);
function localSummary(results) {
  return results.map((m) => {
    if (m.name === 'open_app') return `Запустил: ${(/^Started: (.+?)(?: \(|\.|$)/.exec(m.text) || [])[1] || 'программа'}.`;
    if (m.name === 'close_app') return `Закрыл: ${(/^Closed: (.+?)(?: \(|$)/.exec(m.text) || [])[1] || 'программа'}.`;
    return `Открыл ссылку${(/^Opened (\S+)/.exec(m.text) || [])[1] ? ': ' + /^Opened (\S+)/.exec(m.text)[1] : ''}.`;
  }).join('\n');
}

function buildSystem(settings, tools, { vision, extra, compact, voice } = {}) {
  const names = new Set(tools.map((t) => t.name));
  if (compact) {   // для сервисов с жёстким лимитом (Jarvis Free): короткая подсказка
    const c = [`You are Jarvis, a PC agent. Date ${new Date().toISOString().slice(0, 10)}. Workspace: ${workspaceRoot(settings)}.`,
      'Use tools; dangerous ones need user approval (never retry a denied call). Be brief. Answer in the user\'s language (Russian even if typed in Latin letters).'];
    if (names.has('open_app')) c.push('Open programs with open_app, operate windows with ui_list/ui_click/ui_type, keys with key_press.');
    if (voice) c.push('VOICE MODE: the reply is read aloud: 1-3 short natural sentences, no markdown, lists, code or URLs.');
    if (settings.customInstructions && settings.customInstructions.trim()) c.push(settings.customInstructions.trim().slice(0, 400));
    if (extra) c.push(String(extra).slice(0, 2500));
    return c.join('\n');
  }
  const lines = [
    'You are Jarvis, a local desktop agent running on the user\'s computer.',
    `Platform: ${process.platform}. Current date: ${new Date().toISOString().slice(0, 16).replace('T', ' ')}. Workspace folder: ${workspaceRoot(settings)}`,
    'You can inspect and edit files, run commands, use git, browse the web and control the PC with the provided tools.',
    (settings.fullAutonomy ? 'The user enabled FULL AUTONOMY: tool calls run without approval. Act decisively, but double-check anything destructive or irreversible (deleting, overwriting, formatting, sending data out) before doing it, and tell the user what you changed.' : 'Every dangerous tool call is shown to the user for approval. If a call is denied, do not retry it: adapt or explain.'),
    'Prefer relative paths inside the workspace. Read a file before editing it.',
    'You can fully operate the PC: mouse (mouse_move/mouse_click/mouse_drag/mouse_scroll), keyboard (key_press incl. win+key, type_text), windows (window_control, list_windows), processes (process_list/process_kill), clipboard, files, and — if enabled — run_admin for administrator rights. Never claim you cannot do something without first checking your tool list.',
    'Be efficient: do not narrate each step, make several independent calls in one turn when possible, and never repeat a call that failed — change the approach or tell the user what is blocking you.',
    (voice ? ({ ru: 'Always reply in Russian.', en: 'Always reply in English.', hy: 'Always reply in Armenian (Armenian script).' }[settings.live && settings.live.lang] || 'Reply in the language the user spoke: Armenian (in Armenian script), English or Russian. Never switch to English if the user spoke Russian.') : settings.language === 'ru' ? 'Always answer in Russian.' : settings.language === 'en' ? 'Always answer in English.' : 'Answer in the user\'s language') + ' and keep answers short; show command output only when it matters. If the user writes Russian in Latin letters (translit, e.g. "otkroi opera"), understand it and reply in Russian using Cyrillic.'
  ];
  if (names.has('open_app') || names.has('ui_list')) {
    lines.push(
      'Controlling the PC — use this order: (1) open_app to launch a program by name, open_url for websites, run_command (Start-Process) for files; after launching call list_windows to confirm the window exists. ' +
      '(2) ui_list + ui_click / ui_type to operate a window by element names — no screenshots or coordinates needed. ' +
      '(3) key_press shortcuts, e.g. in a browser: ctrl+l, then type_text the address, then key_press enter. ' +
      (vision && names.has('screenshot')
        ? '(4) screenshot + click_at only when the above fails; screenshots are slow and limited per task.'
        : '(4) You cannot see images, so never ask for screenshots; rely on ui_list.'));
  }
  if (voice) lines.push('VOICE MODE: your reply is read aloud to the user. Answer in 1-3 short, natural spoken sentences. No markdown, lists, code blocks or URLs unless the user explicitly asks. Before a long action say briefly what you are going to do.');
  if (!tools.length) lines.push('No tools are available right now: answer from your own knowledge.');
  if (settings.customInstructions && settings.customInstructions.trim()) lines.push('User\'s standing instructions:\n' + settings.customInstructions.trim());
  if (extra) lines.push(extra);
  return lines.join('\n');
}

// Умный выбор: в запрос уходит только нужный набор инструментов — быстрее и дешевле.
// Остальные по-прежнему можно вызвать (если модель знает их имя): это лишь «мягкое» скрытие.
const CORE_TOOLS = new Set(['list_dir', 'read_file', 'write_file', 'edit_file', 'search_files', 'run_command', 'web_fetch', 'web_search', 'open_url', 'git_status', 'git_diff', 'open_app', 'close_app', 'wait', 'ask_user', 'use_skill', 'find_skills', 'read_skill_file', 'spawn_agents', 'schedule_task', 'list_schedules', 'cancel_schedule', 'telegram_send', 'telegram_read', 'get_settings', 'change_settings', 'change_security_settings', 'select_model', 'add_provider', 'open_settings', 'memory_save', 'memory_read', 'memory_list', 'memory_search', 'settings_change', 'app_edit', 'app_write', 'app_undo']);
const GROUPS = [
  { rx: /мыш|курсор|клик|кликн|нажм|окн|экран|скриншот|клавиш|введи|напечат|громк|звук|музык|плеер|буфер|кнопк|вкладк|прокрут|перетащ|свернут|разверн|mouse|click|window|screen|key|type|volume|clipboard|scroll|drag|minimi|maxim|\bui\b|сделай скрин/i,
    names: ['mouse_position', 'mouse_move', 'mouse_click', 'mouse_drag', 'mouse_scroll', 'key_press', 'type_text', 'click_at', 'screenshot', 'media_control', 'clipboard_get', 'clipboard_set', 'window_control', 'focus_window', 'list_windows', 'ui_list', 'ui_click', 'ui_type'] },
  { rx: /процесс|память|\bram\b|\bcpu\b|диск|систем|реестр|убей|заверши|process|system|registry|kill|ресурс|нагруз|батаре/i, names: ['process_list', 'process_kill', 'system_info', 'registry_read'] },
  { rx: /commit|коммит|push|пуш|закоммит/i, names: ['git_commit', 'git_push'] },
  { rx: /удали|перемест|копиру|скопиру|переимен|создай папк|delete|move|copy|rename|mkdir|folder|папк/i, names: ['make_dir', 'copy_path', 'move_path', 'delete_path'] },
  { rx: /админ|admin|uac|служб|service|установи|install|права|драйвер|брандмауэр|firewall/i, names: ['run_admin'] }
];
function selectTools(defs, history, settings) {
  if (settings.smartTools === false) return defs;
  const lastUser = [...history].reverse().find((m) => m.role === 'user');
  const text = String(lastUser?.text || '');
  const names = new Set(CORE_TOOLS);
  for (const g of GROUPS) if (g.rx.test(text)) g.names.forEach((n) => names.add(n));
  // инструменты, которые уже применялись в этом диалоге (последние сообщения), остаются в наборе
  for (const m of history.slice(-30)) { if (m.role === 'assistant') (m.toolCalls || []).forEach((c) => names.add(c.name)); }
  return defs.filter((d) => names.has(d.name) || d.category === 'mcp');
}

function allowedTools(all, settings, { vision = true } = {}) {
  return all.filter((t) => {
    if (settings.toolToggles?.[t.name] === false) return false;
    if (settings.access === 'readonly' && (t.danger || t.category === 'gui' || t.category === 'admin')) return false;
    if (t.category === 'admin' && !settings.allowAdmin) return false;
    if (/^memory_/.test(t.name) && settings.memoryEnabled === false) return false;
    if (/^(use_skill|find_skills|read_skill_file)$/.test(t.name) && settings.skillsEnabled === false) return false;   // права администратора — только по явному разрешению
    if (!vision && NEEDS_VISION.has(t.name)) return false;
    return true;
  });
}

// Старые длинные результаты инструментов и скриншоты сокращаем, чтобы не выйти за контекст.
function compact(history) {
  const total = history.reduce((n, m) => n + (m.text?.length || 0) + (m.images?.reduce((k, i) => k + i.b64.length, 0) || 0), 0);
  if (total < 350000) return history;
  const keepFrom = Math.max(0, history.length - 8);
  let imagesLeft = 1;
  const out = history.slice();
  for (let i = out.length - 1; i >= 0; i--) {
    const m = out[i];
    if (m.role !== 'tool') continue;
    let c = m;
    if (m.images?.length) { if (imagesLeft > 0) imagesLeft--; else c = { ...c, images: undefined, text: (c.text || '') + '\n[скриншот удалён из контекста]' }; }
    if (i < keepFrom && (c.text || '').length > 1500) c = { ...c, text: c.text.slice(0, 1500) + '\n… [сокращено]' };
    out[i] = c;
  }
  return out;
}

function closeOrphans(history) {
  const answered = new Set(history.filter((m) => m.role === 'tool').map((m) => m.id));
  for (const m of history.filter((x) => x.role === 'assistant' && x.toolCalls))
    for (const c of m.toolCalls) if (!answered.has(c.id)) history.push({ role: 'tool', id: c.id, name: c.name, text: 'Cancelled before execution.', denied: true });
}

/**
 * Агентный цикл. Меняет history на месте.
 * candidates: [{provider, label, reason}] — первый основной, остальные запасные (другой аккаунт или модель).
 * ask({callId,name,category,preview}) -> 'once' | 'session' | 'deny'
 */
async function runAgent({ provider, candidates, tools, settings, history, emit, ask, askUser, redact = (s) => s, signal, sessionAllowed = new Set(), extraSystem = '', maxSteps, fastFinish = false, voice = false, chatId = '', onResult = null, prepProvider = null }) {
  const cands = candidates && candidates.length ? candidates : [{ provider, label: provider.name || provider.model, reason: '' }];
  const limit = maxSteps || settings.maxSteps || 40;
  const idleMs = Math.max(20, settings.stepTimeoutSec || 90) * 1000;
  let ci = 0, defs, toolDefs, system;
  const calls = new Map();   // сигнатура вызова → сколько раз повторён
  const abortCheck = () => { if (signal?.aborted) { const e = new Error('aborted'); e.name = 'AbortError'; throw e; } };

  const prepare = () => {
    const vision = canSee(cands[ci].provider.model);
    defs = allowedTools(tools.list, settings, { vision });
    if (cands[ci].provider.noTools) defs = [];   // модель/сервис не умеет инструменты — только текстовые ответы
    toolDefs = defs.map((t) => ({ name: t.name, description: t.description, schema: t.schema }));   // уточняется на каждом шаге (selectTools)
    system = buildSystem(settings, defs, { vision, extra: extraSystem, compact: cands[ci].provider.presetId === 'orbit', voice });
  };
  const announce = (why) => emit({ type: 'model', label: cands[ci].label, model: cands[ci].provider.model, reason: why || cands[ci].reason || '' });
  prepare();
  tools.state.shots = 0;
  if (cands.length > 1 || cands[0].reason) announce();

  try {
    for (let step = 0; step < limit; step++) {
      abortCheck();
      emit({ type: 'status', text: step === 0 ? 'Думаю…' : `Шаг ${step + 1}: думаю…` });
      let started = false, r, rounds = 0;
      const limits = {}, shrinks = {};   // ci → максимум символов истории / сколько раз уже сжимали
      for (;;) {
        let prepErr = '';
        const sent = selectTools(defs, history, settings);
        const sentDefs = sent.map((t) => ({ name: t.name, description: t.description, schema: t.schema }));
        const hist = fitHistory(compact(history), limits[ci] || Infinity);
        const callStart = Date.now();
        if (prepProvider) { try { await prepProvider(cands[ci].provider, emit); } catch (e) { prepErr = 'HTTP 503: ' + e.message; } }
        r = prepErr ? { error: prepErr } : await chat(cands[ci].provider, {
          system, history: hist, tools: cands[ci].provider.noTools ? [] : sentDefs, signal, idleMs, retries: (cands.length > 1 || (settings.retryRounds ?? 2) > 0) ? 0 : 2,
          temperature: typeof settings.temperature === 'number' ? settings.temperature : undefined,
          maxTokens: settings.maxTokens || undefined, stream: settings.stream === false ? false : undefined,
          reasoning: cands[ci].provider.reasoning || undefined,
          onStatus: (t) => emit({ type: 'status', text: t }),
          onText: (d) => { if (!started) { started = true; emit({ type: 'assistant-start' }); } emit({ type: 'assistant-delta', text: d }); }
        });
        if (onResult) { try { onResult({ providerId: cands[ci].provider.id, providerName: cands[ci].provider.name, model: cands[ci].provider.model, ok: !r.error, error: r.error, ms: Date.now() - callStart }); } catch { /* память авто-режима не критична */ } }
        if (!r.error) {                                   // оценка токенов по длине текста (у разных провайдеров точный счёт свой)
          const inChars = String(system).length + JSON.stringify(sentDefs).length + charSize(hist), outChars = String(r.text || '').length + JSON.stringify(r.toolCalls || []).length;
          emit({ type: 'usage', input: Math.ceil(inChars / 3.6), output: Math.ceil(outChars / 3.6), estimated: true, providerId: cands[ci].provider.id, providerName: cands[ci].provider.name, model: cands[ci].provider.model });
        }
        if (!r.error || started) break;
        // 1) «Слишком длинный запрос» — сначала сжимаем историю и пробуем ту же модель ещё раз.
        if (TOO_LONG.test(r.error) && (shrinks[ci] || 0) < 3 && charSize(hist) > 1500) {
          shrinks[ci] = (shrinks[ci] || 0) + 1;
          limits[ci] = Math.floor(charSize(hist) * 0.4);
          emit({ type: 'status', text: 'Запрос слишком длинный для модели — сокращаю историю и повторяю…' });
          continue;
        }
        // 2) Другая модель или аккаунт.
        if (ci + 1 < cands.length && isFailoverError(r.error)) {
          const from = cands[ci].label; ci++; prepare();
          emit({ type: 'status', text: `Ошибка у «${from}» — пробую «${cands[ci].label}»` });
          announce(`переключение после ошибки: ${String(r.error).slice(0, 80)}`);
          continue;
        }
        // 3) Все кандидаты перебраны, но ошибка временная (лимит, очередь, сеть) — ждём и пробуем круг заново.
        if (TRANSIENT.test(r.error) && rounds < (settings.retryRounds ?? 2)) {
          rounds++;
          const wait = (settings.retryBaseSec ?? 4) * rounds;
          emit({ type: 'status', text: `Все модели сейчас заняты — повторю через ${wait} с (повтор ${rounds} из ${settings.retryRounds ?? 2})…` });
          await new Promise((res) => { const t = setTimeout(res, wait * 1000); signal?.addEventListener('abort', () => { clearTimeout(t); res(); }, { once: true }); });
          abortCheck();
          ci = 0; prepare(); announce('повторная попытка');
          continue;
        }
        break;
      }
      if (started) emit({ type: 'assistant-end', text: r.text });
      if (r.error) { emit({ type: 'error', text: r.error }); return; }
      if (r.text || r.toolCalls.length) history.push({ role: 'assistant', text: r.text, toolCalls: r.toolCalls.length ? r.toolCalls : undefined });
      if (!r.toolCalls.length) { if (!r.text) emit({ type: 'status', text: 'Модель вернула пустой ответ.' }); return; }

      const before = history.length;
      for (const call of r.toolCalls) {
        abortCheck();
        await execCall(call);
      }
      // Быстрое завершение: «открой/закрой программу» — после успешного запуска модель не нужна.
      if (fastFinish && r.toolCalls.every((c) => FAST_END.has(c.name))) {
        const results = history.slice(before).filter((m) => m.role === 'tool');
        if (results.length === r.toolCalls.length && results.every((m) => !m.denied && !/^(ERROR|TIMEOUT)/.test(m.text) && !/still open/.test(m.text))) {
          const text = localSummary(results);
          history.push({ role: 'assistant', text });
          emit({ type: 'assistant-start' }); emit({ type: 'assistant-delta', text }); emit({ type: 'assistant-end', text });
          return;
        }
      }
    }
    emit({ type: 'status', text: `Достигнут лимит в ${limit} шагов.` });
    emit({ type: 'limit', steps: limit });
  } finally {
    closeOrphans(history);
  }

  async function execCall(call) {
    const tool = tools.find(call.name);
    const base = { type: 'tool', callId: call.id, name: call.name };
    let args = {};
    try { args = JSON.parse(call.args || '{}'); } catch { /* пусто */ }
    const finish = (text, state, extra = {}) => {
      history.push({ role: 'tool', id: call.id, name: call.name, text, denied: state === 'denied', images: extra.images });
      emit({ ...base, summary: tool?.summarize?.(args) ?? '', state, output: text, hasImages: !!extra.images?.length, images: extra.images });
    };
    if (!tool) return finish(`ERROR: unknown tool '${call.name}'`, 'error');
    if (!defs.includes(tool)) return finish(`ERROR: tool '${call.name}' is not available (disabled in security settings or not usable with this model)`, 'denied');

    // Защита от зацикливания: один и тот же вызов снова и снова.
    const sig = call.name + '\u0000' + call.args;
    const n = (calls.get(sig) || 0) + 1; calls.set(sig, n);
    if (n >= 5) { emit({ type: 'error', text: `Агент зациклился: «${call.name}» вызван ${n} раза с теми же параметрами. Остановлено.` }); finish('ERROR: repeated call, run stopped', 'error'); const e = new Error('aborted'); e.name = 'AbortError'; e.loop = true; throw e; }
    if (n >= 3) return finish(`ERROR: you already made this exact call ${n - 1} times. Do not repeat it: change the approach or ask the user.`, 'error');

    const meta = { ...base, summary: tool.summarize(args), danger: tool.danger, category: tool.category };
    emit({ ...meta, state: 'pending' });

    const autoOk = (settings.autoApproveFiles && tool.category === 'files') || (settings.fullAutonomy && !tool.noSession);   // «без вопросов»; run_admin всё равно спрашивает
    if (tool.danger && !autoOk && (tool.noSession || !sessionAllowed.has(tool.name))) {
      emit({ type: 'status', text: `Жду подтверждения: ${tool.name}` });
      let preview; try { preview = tool.preview(args); } catch { preview = call.args; }
      const decision = await ask({ callId: call.id, name: tool.name, category: tool.category, preview, noSession: !!tool.noSession });
      abortCheck();
      if (decision === 'deny') return finish('USER DENIED THIS ACTION.', 'denied');
      if (decision === 'session' && !tool.noSession) sessionAllowed.add(tool.name);
    }
    emit({ ...meta, state: 'running' });
    emit({ type: 'status', text: `Выполняю ${tool.name}…` });
    let res;
    try { res = await tool.run(args, { signal, chatId, maxScreenshots: 8, askUser: askUser ? (q) => askUser({ callId: call.id, ...q }) : null }); }
    catch (e) { if (e.name === 'AbortError' || signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' }); res = 'ERROR: ' + e.message; }
    const text = redact(typeof res === 'string' ? res : res.text);
    const images = typeof res === 'string' ? undefined : res.images;
    const clipped = text.length > 30000 ? text.slice(0, 30000) + '\n… (truncated)' : text;
    const failed = /^(ERROR|TIMEOUT)/.test(clipped);
    finish(clipped, failed ? 'error' : 'ok', { images });
  }
}

module.exports = { selectTools, runAgent, allowedTools, buildSystem, compact, canSee, isFailoverError };
