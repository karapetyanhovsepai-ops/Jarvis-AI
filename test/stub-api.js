window.ORBIT_TEST_INLINE = true;
// Подставляется вместо preload в браузерной проверке интерфейса.
(() => {
  const handlers = { agent: [], check: [], clip: [] };
  const PRESETS = [
    { id: 'omniroute', name: 'OmniRoute (умный роутер)', kind: 'openai', baseUrl: 'http://localhost:20128/v1', keyUrl: 'http://localhost:20128/dashboard/api-manager', group: 'router', gateway: true, probe: true, needsKey: true, free: true, startHint: 'Запустите OmniRoute.', note: 'Локальный роутер: одна точка входа ко многим провайдерам.' },
    { id: 'orbit', name: 'Jarvis Free', group: 'builtin', kind: 'openai', baseUrl: 'x', keyUrl: '', free: true, builtin: true, needsKey: false, note: 'Встроенная бесплатная модель «orbit»: работает сразу, без ключа.' },
    { id: 'openrouter', group: 'free', name: 'OpenRouter', kind: 'openai', baseUrl: 'https://openrouter.ai/api/v1', keyUrl: 'https://openrouter.ai/settings/keys', oauth: 'openrouter', free: true, needsKey: true, note: 'Вход через браузер выдаёт ключ автоматически; есть бесплатные модели (:free)' },
    { id: 'gemini', group: 'free', name: 'Google Gemini', kind: 'openai', baseUrl: 'x', keyUrl: 'https://aistudio.google.com/apikey', free: true, needsKey: true, note: 'Бесплатный ключ в Google AI Studio' },
    { id: 'groq', group: 'free', name: 'Groq', kind: 'openai', baseUrl: 'x', keyUrl: 'https://console.groq.com/keys', free: true, needsKey: true, note: 'Бесплатный тариф, очень быстро' },
    { id: 'openai', group: 'paid', name: 'OpenAI', kind: 'openai', baseUrl: 'x', keyUrl: 'https://platform.openai.com/api-keys', needsKey: true, note: 'Платный API' },
    { id: 'anthropic', group: 'paid', name: 'Anthropic (Claude)', kind: 'anthropic', baseUrl: 'x', keyUrl: 'https://console.anthropic.com', needsKey: true, note: 'Платный API' },
    { id: 'ollama', group: 'local', name: 'Ollama (локально)', kind: 'openai', baseUrl: 'http://localhost:11434/v1', keyUrl: 'https://ollama.com', needsKey: false, free: true, note: 'Работает на вашем ПК, ключ не нужен' },
    { id: 'custom', group: 'custom', name: 'Свой endpoint', kind: 'openai', baseUrl: '', keyUrl: '', needsKey: true, note: 'Любой OpenAI-совместимый API' }
  ];
  const settings = { providers: [], activeProviderId: '', workspace: '', access: 'full', toolToggles: {}, auto: { enabled: false, prefer: 'balanced', orbitForSimple: false }, failover: true, voice: { providerId: '', model: '', language: 'ru' }, live: { voice: '', rate: 1, pauseMs: 700, speak: true, hotkey: true }, reasoning: 'auto', temperature: null, maxTokens: 8192, stream: true, language: 'auto', autoApproveFiles: false, commandTimeoutSec: 120, notify: true, accent: 'violet', retryRounds: 2, fastFinish: true, customInstructions: '', maxSteps: 40, stepTimeoutSec: 90, sendKey: 'enter', fontSize: 'md' };
  const chats = new Map(); let list = []; let approveResolve = null;
  const pub = () => JSON.parse(JSON.stringify(settings));
  const emit = (ev) => handlers.agent.forEach((f) => f(ev));
  window.__emit = emit; window.__chatIds = () => [...chats.keys()];
  window.__log = []; window.__notes = [{ name: 'цвет', title: 'Любимый цвет', content: 'синий', updated: 1 }]; window.__skills = [{ id: 'pdf-helper', name: 'pdf-helper', description: 'Работа с PDF', enabled: true }]; window.__mcp = []; window.__cloud = { url: '', email: '' };
  const MODELS = ['anthropic/claude-sonnet-4.5', 'openai/gpt-4o-mini', 'meta-llama/llama-3.3-70b-instruct:free', 'google/gemma-2-9b-it:free', 'mistralai/mistral-7b-instruct', 'qwen/qwen-2.5-72b-instruct', 'deepseek/deepseek-chat', 'x-ai/grok-3-mini'];
  window.api = {
    getState: async () => ({ presets: PRESETS, groups: [['builtin', 'ВСТРОЕННЫЙ'], ['router', 'РОУТЕРЫ (ОДИН ВХОД КО МНОГИМ)'], ['free', 'БЕСПЛАТНЫЕ И С БЕСПЛАТНЫМ ТАРИФОМ'], ['paid', 'ПЛАТНЫЕ'], ['local', 'ЛОКАЛЬНЫЕ'], ['custom', 'СВОЙ ENDPOINT']], settings: pub(), chats: list, running: window.__runningChat ? [window.__runningChat] : [], platform: 'win32', workspace: 'C:\\Users\\me\\projects\\kassamagazin' }),
    saveProvider: async (i) => {
      let p = settings.providers.find((x) => x.id === i.id);
      if (!p) {
        const pr = PRESETS.find((x) => x.id === i.presetId);
        let name = (i.name || pr.name).trim(), n = 2; const names = settings.providers.map((x) => x.name);
        const base = name; while (names.includes(name)) name = base + ' ' + n++;
        p = { id: 'p' + Math.random().toString(36).slice(2, 7), presetId: i.presetId, name, kind: pr.kind, baseUrl: pr.baseUrl, model: '', models: [], connected: null, hasKey: false, keyHint: '' };
        settings.providers.push(p); settings.activeProviderId ||= p.id;
      } else if (i.name) p.name = i.name;
      if (i.apiKey) { p.hasKey = true; p.keyHint = '••••' + i.apiKey.slice(-4); }
      if (i.autoInclude !== undefined) p.autoInclude = i.autoInclude;
      window.__log.push(['save', p.id, p.name]);
      return JSON.parse(JSON.stringify(p));
    },
    deleteProvider: async (id) => { settings.providers = settings.providers.filter((p) => p.id !== id); settings.activeProviderId = settings.providers[0]?.id || ''; return pub(); },
    setActive: async ({ id, model }) => { const p = settings.providers.find((x) => x.id === id); if (model) p.model = model; settings.activeProviderId = id; return pub(); },
    loadModels: async (id) => { const p = settings.providers.find((x) => x.id === id); await new Promise((r) => setTimeout(r, 150)); p.connected = true; p.models = MODELS.map((m) => ({ id: m, free: m.endsWith(':free'), toolsHint: true })); return JSON.parse(JSON.stringify(p)); },
    checkModel: async ({ id, model }) => { const p = settings.providers.find((x) => x.id === id); const m = p.models.find((x) => x.id === model); m.check = { ok: true, tools: true, ms: 800, at: 1 }; handlers.check.forEach((f) => f({ providerId: id, model, check: m.check })); return p; },
    checkAll: async ({ id, models }) => {
      const p = settings.providers.find((x) => x.id === id);
      for (const mid of models) {
        await new Promise((r) => setTimeout(r, 60));
        const m = p.models.find((x) => x.id === mid);
        const i = MODELS.indexOf(mid);
        m.check = i === 4 ? { ok: false, tools: false, error: 'HTTP 404: No endpoints found for this model', ms: 100 } : i === 5 ? { ok: true, tools: false, ms: 900 } : { ok: true, tools: true, ms: 700 + i * 30 };
        handlers.check.forEach((f) => f({ providerId: id, model: mid, check: m.check }));
      }
      return p;
    },
    cancelChecks: async () => {}, loginOpenRouter: async () => ({ ok: false, error: 'stub' }), cancelLogin: async () => {},
    watchClipboard: async () => {}, unwatchClipboard: async () => {},
    setSettings: async (patch) => { for (const [k, v] of Object.entries(patch)) settings[k] = (v && typeof v === 'object' && !Array.isArray(v) && settings[k] && typeof settings[k] === 'object') ? { ...settings[k], ...v } : v; window.__log.push(['set', JSON.stringify(patch)]); return { settings: pub(), workspace: 'C:\\Users\\me\\projects\\kassamagazin' }; },
    pickWorkspace: async () => null,
    listTools: async () => [
      { name: 'list_dir', category: 'files', danger: false, description: 'Список папки' }, { name: 'write_file', category: 'files', danger: true, description: 'Запись файла' },
      { name: 'run_command', category: 'shell', danger: true, description: 'PowerShell' }, { name: 'screenshot', category: 'gui', danger: true, description: 'Снимок экрана' }],
    resetSession: async () => {},
    setZoom: (f) => { window.__log.push(['zoom', f]); },
    exportChat: async (id) => { window.__log.push(['export', id]); return { ok: true, path: 'C:\\x\\chat.md' }; },
    openLive: async () => { window.__log.push(['openLive']); }, closeLive: async () => { window.__log.push(['closeLive']); }, liveExpand: async () => { window.__log.push(['liveExpand']); }, livePin: async (on) => { window.__log.push(['livePin', on]); },
    probe: async (url) => { window.__log.push(['probe', url]); return { running: true, needsKey: true, status: 401 }; },
    openDataFolder: async () => {},
    answer: async (callId, answer) => { window.__log.push(['answer', callId, answer]); },
    memoryList: async () => ({ enabled: settings.memoryEnabled !== false, dir: 'C:\\Jarvis\\memory', notes: JSON.parse(JSON.stringify(window.__notes)) }),
    memorySave: async ({ title, content }) => { if (!title) return { enabled: true, notes: window.__notes, error: 'пустое название' }; const i = window.__notes.findIndex((n) => n.title === title); const n = { name: title.toLowerCase(), title, content, updated: 1 }; if (i >= 0) window.__notes[i] = n; else window.__notes.push(n); window.__log.push(['memorySave', title]); return { enabled: true, notes: window.__notes }; },
    memoryDelete: async (name) => { window.__notes = window.__notes.filter((n) => n.name !== name); window.__log.push(['memoryDelete', name]); return { enabled: true, notes: window.__notes }; },
    memoryClear: async () => { window.__notes = []; return { enabled: true, notes: [] }; }, memoryOpen: async () => {},
    skillsList: async () => ({ enabled: settings.skillsEnabled !== false, auto: settings.skillsAuto !== false, dir: 'C:\\Jarvis\\skills', items: JSON.parse(JSON.stringify(window.__skills)) }),
    skillsToggle: async ({ id, enabled }) => { window.__skills.find((s) => s.id === id).enabled = enabled; window.__log.push(['skillToggle', id, enabled]); return {}; },
    skillsImport: async () => ({ canceled: true }), skillsOpen: async () => {},
    skillsCreate: async (d) => { if (window.__skills.some((s) => s.id === d.name)) return { error: 'skill с таким названием уже есть' }; window.__skills.push({ id: d.name, name: d.name, description: d.description, enabled: true }); return {}; },
    skillsRemove: async (id) => { window.__skills = window.__skills.filter((s) => s.id !== id); return {}; },
    mcpState: async () => ({ servers: JSON.parse(JSON.stringify(window.__mcp)), status: window.__mcp.map((s) => ({ id: s.id, state: s.enabled === false ? 'off' : 'ready', tools: 4, error: '' })), catalog: [{ id: 'playwright', name: 'playwright', title: 'Браузер (Playwright MCP, Microsoft)', desc: 'Управление браузером.', command: 'npx', args: ['-y', '@playwright/mcp@latest'], needs: 'Node.js' }] }),
    mcpSave: async (s) => { let cur = window.__mcp.find((x) => x.id === s.id); if (!cur) { cur = { id: 'm' + window.__mcp.length, env: [] }; window.__mcp.push(cur); } Object.assign(cur, { name: s.name, command: s.command, args: String(s.args || '').split(' ').filter(Boolean), trusted: !!s.trusted, enabled: s.enabled !== false }); window.__log.push(['mcpSave', s.name, !!s.trusted]); return window.api.mcpState(); },
    mcpRemove: async (id) => { window.__mcp = window.__mcp.filter((s) => s.id !== id); return window.api.mcpState(); },
    mcpToggle: async ({ id, enabled }) => { window.__mcp.find((s) => s.id === id).enabled = enabled; return window.api.mcpState(); },
    mcpRestart: async () => ({}), mcpImport: async (t) => { try { JSON.parse(t); } catch { return { error: 'это не JSON' }; } window.__mcp.push({ id: 'i', name: 'imported', command: 'npx', args: [], enabled: false, env: [] }); return window.api.mcpState(); },
    monitorGet: async () => ({ days: ['12-08', '12-09', '12-10', '12-11', '12-12', '12-13', '12-14'].map((d, i) => ({ date: '2026-' + d, in: i * 4000, out: i * 900, req: i * 3 })),
      providers: [{ id: 'g', name: 'Groq', builtin: false, req: 12, in: 20000, out: 4000, wReq: 40, wTok: 90000, models: [{ model: 'llama-3.3-70b', req: 40, tok: 90000 }], limited: 1, rate: 'запросов: 29 из 30 · токенов: 5.0k из 6.0k', ratePct: 83, balance: '', balancePct: null },
        { id: 'or', name: 'OpenRouter', builtin: false, req: 3, in: 5000, out: 900, wReq: 9, wTok: 22000, models: [], limited: 0, rate: '', ratePct: null, balance: 'осталось $8.50 из $10.00', balancePct: 85 },
        { id: 'free', name: 'Jarvis Free', builtin: true, req: 5, in: 7000, out: 1200, wReq: 11, wTok: 30000, models: [], limited: 0, rate: '', ratePct: null, balance: '', balancePct: null }],
      chats: [{ title: 'Подключить код райдер', tok: 54000 }, { title: 'Скриншот экрана', tok: 12000 }], totals: { todayTok: 27000, todayReq: 20, weekTok: 142000, weekReq: 60 },
      free: { models: 18, checked: 18, working: 7, tools: 5, limitedHosts: [{ host: 'text.pollinations.ai', limited: 2 }] } }),
    monitorRefresh: async () => api.monitorGet(),
    agentCreate: async (a) => { const id = 'ag' + list.length; list.unshift({ id, title: a.name, updated: Date.now(), agent: { name: a.name, role: a.role || '', main: !!a.main, parentId: '', providerId: a.providerId || '', model: a.model || '' } }); return { id, chats: list.slice() }; },
    schedList: async () => window.__sched || [], schedSave: async (a) => { window.__sched = (window.__sched || []).concat([{ id: 's' + Date.now(), title: a.title, task: a.task, when: a.when, desc: 'каждый день', enabled: true, next: Date.now() + 3600e3, runs: 0 }]); return { ok: true, list: window.__sched }; }, schedToggle: async () => window.__sched || [], schedDelete: async () => (window.__sched = []), schedRun: async () => ({ ok: true, list: window.__sched || [] }), onSchedUpdate: () => () => {},
    openSettingsWindow: async () => true, closeWindow: async () => true, onSettingsPush: () => () => {}, onSettingsGoto: () => () => {},
    tgTest: async () => ({ ok: true, bot: '@jarvis_bot', name: 'Jarvis' }), tgDiscover: async () => ({ ok: true, chats: [{ id: '-100123', title: 'Мой канал', type: 'channel', last: 1 }, { id: '42', title: 'Анна', type: 'private', last: 2 }] }), tgSendTest: async () => ({ ok: true }),
    localState: async () => ({ engine: false, models: [], running: false, last: '', cfg: { enabled: false, model: '', port: 8099 }, cpu: { avx: false, avx2: false, sse42: false }, pc: { ramTotalGB: 4, ramFreeGB: 2.4, cores: 4, cpuName: 'Intel Core2 Quad Q9400', ghz: 2.66, gpu: { name: 'NVIDIA GeForce 210' }, diskFreeGB: 120 }, recommended: 'qwen25-15b', catalog: [{ id: 'qwen25-05b', params: 0.5, name: 'Qwen2.5 0.5B Instruct', note: 'самая лёгкая', size: 400e6, file: 'a.gguf', have: false, fit: { level: 'good', needGB: 1.1, tps: 7.5, speed: 'нормально', reason: '' } }, { id: 'qwen25-15b', params: 1.5, name: 'Qwen2.5 1.5B Instruct', note: 'умнее', size: 1120e6, file: 'b.gguf', have: false, fit: { level: 'good', needGB: 1.9, tps: 2.7, speed: 'медленно', reason: 'медленно, но работает' } }, { id: 'qwen25-7b', params: 7, name: 'Qwen2.5 7B Instruct', note: 'тяжёлая', size: 4680e6, file: 'c.gguf', have: false, fit: { level: 'no', needGB: 5.8, tps: 0.6, speed: 'очень медленно', reason: 'не хватит памяти: нужно ≈5.8 ГБ, у вас всего 4.0 ГБ' } }] }),
    localEnableMini: async () => ({ ok: true }), localInstallEngine: async () => ({ ok: true }), localDownload: async () => ({ ok: true }), localAddFile: async () => ({ ok: false, canceled: true }), localSelect: async () => ({ ok: true }), localSetEnabled: async () => ({ ok: true }), localRemove: async () => ({ ok: true }), localCancel: async () => true, localTest: async () => ({ ok: true, text: 'Привет!', ms: 2300 }), onLocalProgress: () => () => {}, healthReset: async () => api.monitorGet(),
    agentUpdate: async () => list.slice(), onChatsUpdate: () => () => {},
    diagRun: async () => ({ items: [{ id: 'os', title: 'Система', status: 'ok', detail: 'Windows', hint: '' }, { id: 'prov-x', title: 'Провайдер «Без ключа»', status: 'fail', detail: 'нет ключа', hint: 'Вставьте ключ в настройках провайдера.' }, { id: 'voice', title: 'Голосовой ввод', status: 'warn', detail: 'нет провайдера', hint: 'Подключите Groq.' }], report: '✘ отчёт' }),
    diagErrors: async () => [{ t: 1000, level: 'error', area: 'agent', msg: 'HTTP 429 лимит' }], diagOpenLogs: async () => {},
    cloudStatus: async () => ({ configured: !!window.__cloud.url, signedIn: !!window.__cloud.email, email: window.__cloud.email, url: window.__cloud.url }),
    cloudSchema: async () => 'create table public.vaults (...);',
    cloudConfig: async ({ url }) => { window.__cloud.url = url; return { ok: true, status: await window.api.cloudStatus() }; },
    cloudSignIn: async ({ email, password }) => { if (password !== 'pw123456') return { ok: false, error: 'Invalid login credentials' }; window.__cloud.email = email; return { ok: true }; },
    cloudSignUp: async () => ({ ok: true, needsConfirm: true }), cloudSignOut: async () => { window.__cloud.email = ''; return { ok: true }; },
    cloudPush: async ({ passphrase }) => (String(passphrase).length < 8 ? { ok: false, error: 'Кодовая фраза — не короче 8 символов.' } : (window.__log.push(['push']), { ok: true, providers: settings.providers.length })),
    cloudPull: async ({ passphrase, mode }) => (passphrase === 'длинная фраза' ? (window.__log.push(['pull', mode]), { ok: true, added: 1, updated: 0 }) : { ok: false, error: 'Неверная кодовая фраза или данные повреждены' }),
    onQuestion: (cb) => { window.__ask = cb; return () => {}; }, onQuestionClose: () => () => {}, onSettingsChanged: (cb) => { window.__settingsChanged = cb; return () => {}; }, onMcpUpdate: () => () => {}, clearChats: async () => { chats.clear(); list = []; return []; },
    voiceInfo: async () => (settings.providers.some((p) => p.presetId === 'groq') ? { ok: true, provider: 'Groq' } : { ok: false, reason: 'Для голосового ввода подключите Groq (бесплатно) или OpenAI.' }),
    transcribe: async ({ data, mime }) => { window.__log.push(['transcribe', data.length, mime]); return { ok: true, text: (window.__sttSeq && window.__sttSeq.length ? window.__sttSeq.shift() : window.__stt) || 'открой браузер и найди погоду' }; },
    pathForFile: (f) => 'C:\\Users\\me\\' + f.name,
    pinAdd: async ({ chatId, kind, value }) => {
      const c = chats.get(chatId); c.pins ||= [];
      if (kind === 'note') c.pins.push({ id: 'n' + c.pins.length, type: 'note', name: value.slice(0, 40), text: value });
      else if (kind === 'url') c.pins.push({ id: 'u' + c.pins.length, type: 'url', name: new URL(value).host, url: value });
      else if (kind === 'file') c.pins.push({ id: 'f' + c.pins.length, type: 'file', name: 'kassa.cs', path: 'C:\\proj\\kassa.cs' });
      else if (kind === 'folder') c.pins.push({ id: 'd' + c.pins.length, type: 'folder', name: 'proj', path: 'C:\\proj' });
      const images = kind === 'image' ? [{ mime: 'image/png', b64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', name: 'схема.png' }] : [];
      window.__log.push(['pin', kind]); return { ok: true, images, errors: [], pins: JSON.parse(JSON.stringify(c.pins)) };
    },
    pinAddPaths: async ({ chatId, paths }) => { const c = chats.get(chatId); c.pins ||= []; for (const p of paths) c.pins.push({ id: 'p' + c.pins.length, type: 'file', name: p.split('\\').pop(), path: p }); return { ok: true, images: [], errors: [], pins: JSON.parse(JSON.stringify(c.pins)) }; },
    pinRemove: async ({ chatId, id }) => { const c = chats.get(chatId); c.pins = c.pins.filter((p) => p.id !== id); return JSON.parse(JSON.stringify(c.pins)); },
    getChat: async (id) => chats.get(id) || null,
    newChat: async () => { const c = { id: 'c' + Math.random().toString(36).slice(2, 6), title: 'Новый чат', updated: Date.now(), history: [], pins: [] }; chats.set(c.id, c); return c; },
    deleteChat: async (id) => { chats.delete(id); list = list.filter((c) => c.id !== id); return list; },
    send: async ({ chatId, text, images }) => {
      window.__lastSend = { text, images }; window.__runningChat = chatId; window.__sends = (window.__sends || 0) + 1; if (!chats.has(chatId)) chats.set(chatId, { id: chatId, title: 'агент', history: [], pins: [] }); const c = chats.get(chatId); c.history.push({ role: 'user', text }); c.title = text.slice(0, 40); list = [{ id: c.id, title: c.title, updated: 1 }];
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      (async () => {
        await sleep(100); if (settings.auto.enabled) emit({ chatId, type: 'model', label: 'Groq · llama-3.1-8b-instant', reason: 'авто: простой вопрос' }); emit({ chatId, type: 'status', text: 'Думаю…' });
        emit({ chatId, type: 'assistant-start' });
        for (const t of ['Сначала посмотрю ', 'структуру папки.']) { emit({ chatId, type: 'assistant-delta', text: t }); await sleep(60); }
        emit({ chatId, type: 'assistant-end', text: 'Сначала посмотрю структуру папки.' });
        emit({ chatId, type: 'tool', callId: 'a', name: 'list_dir', summary: '.', state: 'pending' }); emit({ chatId, type: 'tool', callId: 'a', name: 'list_dir', summary: '.', state: 'running' });
        await sleep(80); emit({ chatId, type: 'tool', callId: 'a', name: 'list_dir', summary: '.', state: 'ok', output: '[D] src\n[D] test\n    package.json  (802 bytes)\n    README.md  (1200 bytes)' });
        emit({ chatId, type: 'tool', callId: 'b', name: 'write_file', summary: 'notes/plan.md', state: 'pending', category: 'files', danger: true });
        emit({ chatId, type: 'approval', callId: 'b', name: 'write_file', category: 'files', preview: 'Создать файл: notes/plan.md\n12 симв.\n\n# План\n- шаг 1' });
        window.__approve = await new Promise((r) => { approveResolve = r; });
        if (window.__approve === 'deny') emit({ chatId, type: 'tool', callId: 'b', name: 'write_file', summary: 'notes/plan.md', state: 'denied', output: 'USER DENIED THIS ACTION.' });
        else { emit({ chatId, type: 'tool', callId: 'b', name: 'write_file', summary: 'notes/plan.md', state: 'running' }); await sleep(60); emit({ chatId, type: 'tool', callId: 'b', name: 'write_file', summary: 'notes/plan.md', state: 'ok', output: 'Wrote 12 bytes to notes/plan.md' }); }
        emit({ chatId, type: 'tool', callId: 'c', name: 'run_command', summary: 'dotnet build', state: 'error', output: 'exit code: 1\n--- stderr ---\nerror CS0103: The name "x" does not exist' });
        const final = '## Готово\n\nВ папке **два каталога** и файл `package.json`. Пример команды:\n\n```powershell\nGet-ChildItem -Recurse | Select-Object -First 5\n```\n\n- первый пункт\n- второй пункт со ссылкой [сайт](https://example.com)\n\n| Файл | Размер |\n|---|---|\n| package.json | 802 |\n';
        emit({ chatId, type: 'assistant-start' }); emit({ chatId, type: 'assistant-delta', text: final }); await sleep(30); emit({ chatId, type: 'assistant-end', text: final });
        c.history.push({ role: 'assistant', text: final });
        window.__runningChat = null; emit({ chatId, type: 'done', title: c.title, chats: list });
      })();
      return { ok: true, title: c.title };
    },
    stop: async () => { window.__log.push(['stop']); }, approve: async (callId, decision) => { window.__log.push(['approve', callId, decision]); approveResolve && approveResolve(decision); },
    openExternal: async (u) => { window.__log.push(['open', u]); },
    onAgentEvent: (cb) => { handlers.agent.push(cb); return () => {}; }, onCheckUpdate: (cb) => { handlers.check.push(cb); return () => {}; }, onClipboardKey: (cb) => { handlers.clip.push(cb); return () => {}; }
  };
})();
