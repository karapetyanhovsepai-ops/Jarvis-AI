'use strict';
// Общая обёртка над VisiCore (joshkim456/visi, MIT): подписи на русском,
// контроллер живого WebGL-аватара и кешированный генератор превью (1 общий WebGL-контекст).
(() => {
  const FIGURES_META = {
    keeper: { name: 'Хранитель', desc: 'Спокойный и надёжный (small + mountain)' },
    visitor: { name: 'Визитёр', desc: 'Классический спутник (capsule + slight)' },
    sprout: { name: 'Росток', desc: 'Любопытный и дружелюбный (big + slight)' },
    sentinel: { name: 'Страж', desc: 'Строгий и собранный (block + square)' },
    lantern: { name: 'Фонарь', desc: 'Лёгкий и светлый (pebble + column)' },
    flame: { name: 'Искра', desc: 'Живой и энергичный (drop + taper)' },
    warden: { name: 'Смотритель', desc: 'Мудрый и основательный (dome + square)' }
  };
  const HEADS_META = {
    small: 'Малая', capsule: 'Капсула', big: 'Круглая', block: 'Блок',
    pebble: 'Галька', drop: 'Капля', dome: 'Купол', loaf: 'Овал'
  };
  const BODIES_META = {
    mountain: 'Гора', column: 'Колонна', square: 'Плечи', longneck: 'Шея',
    slight: 'Лёгкое', shrug: 'Плечики', taper: 'Конус'
  };
  const FEELINGS_META = {
    calm: 'Спокойный', warm: 'Тёплый', curious: 'Любопытный', unsure: 'Неуверенный',
    delighted: 'Довольный', startled: 'Удивлённый', angry: 'Злой', deflated: 'Унылый',
    docile: 'Кроткий', disdainful: 'Скептичный', neutral: 'Нейтральный'
  };

  const DEFAULT_AVATAR = {
    enabled: true,
    figure: 'visitor',
    head: '',
    body: '',
    restingMood: 'calm',
    expressiveness: 0.9,
    spikiness: 0.3,
    followPointer: true,
    ballWhileWorking: true,
    showInWelcome: true,
    showInHeader: true,
    showInMessages: true,
    liveMode: 'visi',        // 'visi' | 'orb'
    liveFraming: 'face',     // 'face' | 'bust'
    liveCircleStyle: 'glow'  // 'glow' | 'clean' | 'minimal'
  };

  const clampNum = (v, lo, hi, fb) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fb;
  };

  function hasWebGL() {
    try {
      const c = document.createElement('canvas');
      return !!(c.getContext('webgl') || c.getContext('experimental-webgl'));
    } catch { return false; }
  }

  function normalizeAvatar(raw) {
    const V = window.VisiCore;
    const figs = V ? V.FIGURE_NAMES : Object.keys(FIGURES_META);
    const heads = V ? V.HEAD_NAMES : Object.keys(HEADS_META);
    const bodies = V ? V.BODY_NAMES : Object.keys(BODIES_META);
    const feels = V ? V.FEELING_NAMES : Object.keys(FEELINGS_META);
    const src = raw && typeof raw === 'object' ? raw : {};
    const figure = figs.includes(src.figure) ? src.figure : DEFAULT_AVATAR.figure;
    const head = heads.includes(src.head) ? src.head : '';
    const body = bodies.includes(src.body) ? src.body : '';
    const restingMood = feels.includes(src.restingMood) ? src.restingMood : DEFAULT_AVATAR.restingMood;
    return {
      enabled: src.enabled !== false,
      figure,
      head,
      body,
      restingMood,
      expressiveness: clampNum(src.expressiveness, 0, 1, DEFAULT_AVATAR.expressiveness),
      spikiness: clampNum(src.spikiness, 0, 1, DEFAULT_AVATAR.spikiness),
      followPointer: src.followPointer !== false,
      ballWhileWorking: src.ballWhileWorking !== false,
      showInWelcome: src.showInWelcome !== false,
      showInHeader: src.showInHeader !== false,
      showInMessages: src.showInMessages !== false,
      liveMode: src.liveMode === 'orb' ? 'orb' : 'visi',
      liveFraming: src.liveFraming === 'bust' ? 'bust' : 'face',
      liveCircleStyle: ['glow', 'clean', 'minimal'].includes(src.liveCircleStyle) ? src.liveCircleStyle : 'glow',
      tint: /^#[0-9a-f]{6}$/i.test(src.tint || '') ? src.tint : ''
    };
  }

  function charOpts(cfg) {
    const out = { figure: cfg.figure };
    if (cfg.head) out.head = cfg.head;
    if (cfg.body) out.body = cfg.body;
    if (cfg.tint) out.colours = { tint: cfg.tint };   // свой цвет (35% оттенка у каждого настроения)
    return out;
  }

  function createAvatarController(canvas, rawCfg, mountOpts = {}) {
    const V = window.VisiCore;
    if (!V || !canvas) return null;
    const cfg = normalizeAvatar(rawCfg);
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    let store;
    let mounted;
    try {
      store = V.createVisi({
        ...charOpts(cfg),
        restingMood: cfg.restingMood,
        expressiveness: cfg.expressiveness,
        spikiness: cfg.spikiness,
        ballWhileWorking: cfg.ballWhileWorking,
        followPointer: cfg.followPointer
      });
      mounted = V.mount(canvas, store, {
        framing: mountOpts.framing || 'bust',
        target: mountOpts.target ?? null,
        still: !!(mountOpts.still || reduced)
      });
    } catch (e) {
      console.warn('Visi init failed:', e);
      return null;
    }

    let curCfg = cfg;
    let curOpts = { framing: mountOpts.framing || 'bust', target: mountOpts.target ?? null, still: !!(mountOpts.still || reduced) };

    const ctrl = {
      store,
      get config() { return curCfg; },
      updateConfig(nextRaw, nextMountOpts) {
        const next = normalizeAvatar(nextRaw);
        store.character(charOpts(next));
        store.setRestingMood(next.restingMood);
        store.setExpressiveness(next.expressiveness);
        store.setSpikiness(next.spikiness);
        curCfg = next;
        if (nextMountOpts) {
          curOpts = { ...curOpts, ...nextMountOpts };
          mounted.update(curOpts);
        }
      },
      setFraming(framing) {
        curOpts = { ...curOpts, framing: framing === 'face' ? 'face' : 'bust' };
        mounted.update(curOpts);
      },
      setTarget(target) {
        curOpts = { ...curOpts, target };
        mounted.update(curOpts);
      },
      setActivity(act) {
        try {
          if (act === 'listening') store.listen();
          else if (act === 'thinking') store.think();
          else if (act === 'speaking') store.speak();
          else if (act === 'working') store.work();
          else store.idle();
        } catch { /* ignore */ }
      },
      feel(mood, opts) {
        try { store.feel(mood, opts); } catch { /* ignore */ }
      },
      accent(kind, opts) {
        try { store.accent(kind, opts); } catch { /* ignore */ }
      },
      voice(level) {
        try { store.voice(level); } catch { /* ignore */ }
      },
      form(form) {
        try { store.form(form); } catch { /* ignore */ }
      },
      greet() {
        try {
          store.feel('delighted', { over: 0.3, hold: 1.8, settleMotion: true });
          store.accent('soft-nod', { size: 1.1 });
        } catch { /* ignore */ }
      },
      destroy() {
        try { mounted.destroy(); } catch { /* ignore */ }
      }
    };
    return ctrl;
  }

  // Единый скрытый WebGL-контекст и очередь снапшотов, чтобы сетка фигур и сообщения
  // не плодили десятки WebGL-контекстов (лимит Chromium ~8–16).
  const snapCache = new Map();
  let snapCanvas = null;
  let snapQueue = Promise.resolve();
  const snapInflight = new Map();

  function getSnapCanvas(size) {
    if (!snapCanvas) {
      snapCanvas = document.createElement('canvas');
      snapCanvas.style.cssText = 'position:fixed;left:-9999px;top:-9999px;pointer-events:none;opacity:0';
      document.body.appendChild(snapCanvas);
    }
    snapCanvas.width = size;
    snapCanvas.height = size;
    snapCanvas.style.width = size + 'px';
    snapCanvas.style.height = size + 'px';
    return snapCanvas;
  }

  function snapshot(rawCfg, opts = {}) {
    const V = window.VisiCore;
    if (!V) return Promise.resolve('');
    const cfg = normalizeAvatar(rawCfg);
    const size = opts.size || 128;
    const framing = opts.framing === 'face' ? 'face' : 'bust';
    const mood = opts.mood || cfg.restingMood || 'calm';
    const key = [cfg.figure, cfg.head, cfg.body, mood, framing, cfg.spikiness.toFixed(2), cfg.expressiveness.toFixed(2), cfg.tint, size].join('|');
    if (snapCache.has(key)) return Promise.resolve(snapCache.get(key));
    if (snapInflight.has(key)) return snapInflight.get(key);   // тот же снимок уже в очереди

    const job = () => new Promise((resolve) => {
      if (snapCache.has(key)) return resolve(snapCache.get(key));
      if (opts.alive && !opts.alive()) return resolve('');   // экран уже закрыт или перерисован
      let m = null;
      try {
        const c = getSnapCanvas(size);
        const store = V.createVisi({
          ...charOpts(cfg),
          restingMood: mood,
          expressiveness: cfg.expressiveness,
          spikiness: cfg.spikiness,
          ballWhileWorking: false,
          followPointer: false
        });
        m = V.mount(c, store, { framing, still: true, target: { x: 0, y: 0 } });
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            let url = '';
            try { url = c.toDataURL('image/png'); } catch { url = ''; }
            try { m && m.destroy(); } catch { /* ok */ }
            if (url) {
              if (snapCache.size > 80) snapCache.delete(snapCache.keys().next().value);
              snapCache.set(key, url);
            }
            resolve(url);
          });
        });
      } catch {
        try { m && m.destroy(); } catch { /* ok */ }
        resolve('');
      }
    });
    snapQueue = snapQueue.then(job, job);
    const pr = snapQueue; snapInflight.set(key, pr); pr.then(() => snapInflight.delete(key), () => snapInflight.delete(key));
    return pr;
  }

  // Экспортируем и в window (браузер), и в module.exports (тесты Node).
  const api = {
    FIGURES_META, HEADS_META, BODIES_META, FEELINGS_META,
    DEFAULT_AVATAR, hasWebGL, normalizeAvatar, charOpts,
    createAvatarController, snapshot
  };
  if (typeof window !== 'undefined') window.VisiUI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
