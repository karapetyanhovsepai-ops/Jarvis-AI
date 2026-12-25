'use strict';
/* global api */
(() => {
  // ---------- утилиты ----------
  const $ = (id) => document.getElementById(id);
  const ICONS = {
    send: 'M12 4l-7 7 1.4 1.4L11 7.8V20h2V7.8l4.6 4.6L19 11z',
    stop: 'M7 7h10v10H7z',
    star: 'M12 2l2.4 7.6L22 12l-7.6 2.4L12 22l-2.4-7.6L2 12l7.6-2.4z',
    chev: 'M7 10l5 5 5-5z',
    folder: 'M3 6h7l2 2h9v11H3z',
    shield: 'M12 2l8 3v6c0 5-3.4 9.4-8 11-4.6-1.6-8-6-8-11V5z',
    trash: 'M9 4h6l1 1h4v2H4V5h4zM6 9h12l-1 11H7z',
    x: 'M6.4 5L5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12 19 6.4 17.6 5 12 10.6z',
    plus: 'M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z',
    orb: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 2a7 7 0 1 1 0 14 7 7 0 0 1 0-14zm0 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
    download: 'M12 3v10.2l3.6-3.6L17 11l-5 5-5-5 1.4-1.4L11 13.2V3zM5 18h14v2H5z',
    mic: 'M12 14a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v5a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11z',
    gear: 'M3 6h10v2H3zM17 6h4v2h-4zM13 4h4v6h-4zM3 11h4v2H3zM11 11h10v2H11zM7 9h4v6H7zM3 16h12v2H3zM19 16h2v2h-2zM15 14h4v6h-4z'
  };
  const ico = (n, s = 16) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24"><path d="${ICONS[n]}"/></svg>`;
  const h = (tag, attrs = {}, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'hidden') el[k] = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
    return el;
  };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let toastTimer;
  const toast = (msg) => { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3500); };

  // ---------- markdown (безопасный, без внешних библиотек) ----------
  function inline(src) {
    return src.split(/(`[^`\n]+`)/g).map((part, i) => {
      if (i % 2) return `<code>${esc(part.slice(1, -1))}</code>`;
      let s = esc(part);
      s = s.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
      s = s.replace(/(^|[^*\w])\*(?![\s*])(.+?)\*(?![*\w])/g, '$1<i>$2</i>');
      s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="#" data-href="$2">$1</a>');
      s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+[^\s<).,;:!?])/g, '$1<a href="#" data-href="$2">$2</a>');
      return s;
    }).join('');
  }
  function md(text) {
    const lines = String(text).replace(/\r\n/g, '\n').split('\n');
    const out = []; let i = 0;
    const isTableSep = (l) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l || '');
    const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
    while (i < lines.length) {
      const l = lines[i];
      const fence = /^\s*```(.*)$/.exec(l);
      if (fence) {
        const lang = fence[1].trim(); const buf = []; i++;
        while (i < lines.length && !/^\s*```/.test(lines[i])) buf.push(lines[i++]);
        i++;
        out.push(`<div class="code"><div class="code-h"><span>${esc(lang || 'код')}</span><button class="copy">Копировать</button></div><pre><code>${esc(buf.join('\n'))}</code></pre></div>`);
        continue;
      }
      const hd = /^(#{1,6})\s+(.*)$/.exec(l);
      if (hd) { const n = Math.min(3, hd[1].length); out.push(`<h${n}>${inline(hd[2])}</h${n}>`); i++; continue; }
      if (/^\s*\|/.test(l) && isTableSep(lines[i + 1])) {
        const head = cells(l); i += 2; const rows = [];
        while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(cells(lines[i++]));
        out.push(`<div style="overflow:auto"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
        continue;
      }
      const li = /^\s*([-*•]|\d+[.)])\s+(.*)$/.exec(l);
      if (li) {
        const ordered = /\d/.test(li[1]); const items = [];
        while (i < lines.length) { const m = /^\s*([-*•]|\d+[.)])\s+(.*)$/.exec(lines[i]); if (!m) break; items.push(`<li>${inline(m[2])}</li>`); i++; }
        out.push(`<${ordered ? 'ol' : 'ul'}>${items.join('')}</${ordered ? 'ol' : 'ul'}>`);
        continue;
      }
      if (!l.trim()) { i++; continue; }
      const para = [];
      while (i < lines.length && lines[i].trim() && !/^\s*(```|#{1,6}\s|([-*•]|\d+[.)])\s)/.test(lines[i]) && !(/^\s*\|/.test(lines[i]) && isTableSep(lines[i + 1]))) para.push(lines[i++]);
      out.push(`<p>${para.map(inline).join('<br>')}</p>`);
    }
    return out.join('');
  }

  // ---------- состояние ----------
  const S = { presets: [], settings: null, chats: [], chatId: null, chat: null, running: null, workspace: '', live: null };
  const cards = new Map();
  const activeProvider = () => S.settings.providers.find((p) => p.id === S.settings.activeProviderId) || null;
  const providerOfPreset = (id) => S.settings.providers.find((p) => p.presetId === id);

  // ---------- шапка, подписи ----------
  const eligibleCount = () => S.settings.providers
    .filter((p) => p.autoInclude !== false && p.connected !== false)
    .reduce((n, p) => n + (p.models || []).filter((m) => m.check && m.check.ok && m.check.tools).length, 0);
  const ACCENTS = { violet: ['#8c6cf5', '#a88bff'], blue: ['#4c8dff', '#7fb0ff'], green: ['#2fb67a', '#5fd6a0'], orange: ['#e8883a', '#f5ab6b'], pink: ['#e0589a', '#f287bd'] };
  function applyBrand() {                              // режим «без вопросов»: всё красное и имя Altron
    const red = !!S.settings.fullAutonomy && S.settings.access !== 'readonly', name = red ? 'Altron' : (S.settings.look && S.settings.look.name) || 'Jarvis';
    document.documentElement.classList.toggle('altron', red); document.title = name;
    const bt = $('brandText'); if (bt) { const i = document.createElement('i'); i.textContent = name.slice(0, 3); bt.replaceChildren(i, name.slice(3)); }
  }
  // ---------- живой аватар Visi (главный экран + шапка + кешированные иконки сообщений) ----------
  const AV = { hero: null, header: null, preview: null, phase: 'idle', snapKey: '', snapUrl: '' };
  const getAvCfg = () => (window.VisiUI ? window.VisiUI.normalizeAvatar(S.settings && S.settings.avatar) : { enabled: false });
  const avAllowed = () => !!window.VisiUI && !!window.VisiCore && getAvCfg().enabled;
  function avSetPhase(phase) {
    AV.phase = phase;
    const hdr = $('headerAvatar');
    if (hdr) hdr.dataset.phase = phase;
    const mood = getAvCfg().restingMood || 'calm';
    for (const ctrl of [AV.hero, AV.header]) {
      if (!ctrl) continue;
      if (phase === 'thinking') { ctrl.setActivity('thinking'); ctrl.feel('curious', { over: 0.35 }); }
      else if (phase === 'working') { ctrl.setActivity('working'); ctrl.feel('curious', { over: 0.35 }); }
      else if (phase === 'speaking') { ctrl.setActivity('speaking'); ctrl.feel('warm', { over: 0.3 }); }
      else if (phase === 'approval') { ctrl.setActivity('listening'); ctrl.feel('unsure', { over: 0.3 }); ctrl.accent('tilt', { size: 0.9 }); }
      else if (phase === 'error') { ctrl.setActivity('idle'); ctrl.feel('startled', { over: 0.25, hold: 2.2 }); }
      else if (phase === 'done') { ctrl.setActivity('idle'); ctrl.feel('delighted', { over: 0.25, hold: 1.8, settleMotion: true }); ctrl.accent('soft-nod', { size: 1 }); }
      else { ctrl.setActivity('idle'); ctrl.feel(mood, { over: 0.45 }); }
    }
  }
  function syncAvatars() {
    const cfg = getAvCfg();
    const ok = avAllowed();
    const lk = S.settings.look || {};
    const heroSrc = `icons/${lk.icon ? 'icon-' + lk.icon : 'main'}.png`;
    // 1) Приветствие (#sparkBig)
    const spark = $('sparkBig');
    if (spark) {
      if (ok && cfg.showInWelcome) {
        let cv = spark.querySelector('canvas.visi-hero-canvas');
        if (!cv) {
          spark.innerHTML = '';
          spark.classList.add('visi-hero-on');
          cv = document.createElement('canvas');
          cv.className = 'visi-hero-canvas';
          cv.width = 240; cv.height = 240;
          cv.setAttribute('aria-label', 'Аватар Jarvis');
          spark.title = 'Нажмите, чтобы поприветствовать · правый клик — настроить аватар';
          spark.onclick = () => { if (AV.hero) AV.hero.greet(); };
          spark.oncontextmenu = (e) => { e.preventDefault(); openSettings('interface'); };
          spark.append(cv);
          if (AV.hero) { AV.hero.destroy(); AV.hero = null; }
          AV.hero = window.VisiUI.createAvatarController(cv, cfg, { framing: 'bust' });
          if (!AV.hero) { spark.classList.remove('visi-hero-on'); spark.innerHTML = `<img class="hero-img" src="${heroSrc}" alt="">`; }
        } else if (AV.hero) {
          AV.hero.updateConfig(cfg);
        }
      } else {
        if (AV.hero) { AV.hero.destroy(); AV.hero = null; }
        spark.classList.remove('visi-hero-on');
        spark.onclick = null; spark.oncontextmenu = null; spark.title = '';
        spark.innerHTML = `<img class="hero-img" src="${heroSrc}" alt="">`;
      }
    }
    // 2) Компактный кружок в верхней панели (#headerAvatar)
    const hdr = $('headerAvatar');
    const hdrCv = $('headerAvatarCanvas');
    if (hdr && hdrCv) {
      if (ok && cfg.showInHeader) {
        hdr.hidden = false;
        if (!AV.header) AV.header = window.VisiUI.createAvatarController(hdrCv, cfg, { framing: 'face' });
        else AV.header.updateConfig(cfg);
        if (!AV.header) hdr.hidden = true;
        hdr.onclick = () => { if (AV.header) AV.header.greet(); };
        hdr.oncontextmenu = (e) => { e.preventDefault(); openSettings('interface'); };
      } else {
        if (AV.header) { AV.header.destroy(); AV.header = null; }
        hdr.hidden = true;
      }
    }
    // 3) Обновляем кеш иконки для сообщений AI
    const key = JSON.stringify([cfg.figure, cfg.head, cfg.body, cfg.restingMood, cfg.expressiveness, cfg.spikiness]);
    if (ok && cfg.showInMessages && key !== AV.snapKey) {
      AV.snapKey = key;
      window.VisiUI.snapshot(cfg, { framing: 'face', size: 64 }).then((url) => {
        if (url && AV.snapKey === key) {
          AV.snapUrl = url;
          document.querySelectorAll('.msg.ai .ai-ava').forEach((img) => { img.src = url; img.hidden = false; });
        }
      });
    } else if (!ok || !cfg.showInMessages) {
      document.querySelectorAll('.msg.ai .ai-ava').forEach((img) => { img.hidden = true; });
    }
  }
  function decorateAiAvatar(el) {
    if (!el || !avAllowed() || !getAvCfg().showInMessages) return el;
    if (el.querySelector(':scope > .ai-ava')) return el;
    const img = h('img', { class: 'ai-ava', alt: '', 'aria-hidden': 'true' });
    if (AV.snapUrl) img.src = AV.snapUrl;
    else {
      img.hidden = true;
      window.VisiUI.snapshot(getAvCfg(), { framing: 'face', size: 64 }).then((url) => {
        if (url) { AV.snapUrl = url; img.src = url; img.hidden = false; }
      });
    }
    el.prepend(img);
    el.classList.add('has-ava');
    return el;
  }

  function applyLook() {
    const lk = S.settings.look || {}, root = document.documentElement;
    root.classList.toggle('glass', (lk.glass || 0) > 0); root.classList.toggle('glow', lk.glow !== false);
    root.style.setProperty('--glass', String((lk.glass || 0) / 100)); root.style.setProperty('--blur', Math.round((lk.glass || 0) * 0.26) + 'px');
    root.style.setProperty('--r', (lk.radius || 16) + 'px'); root.dataset.bg = lk.bg || 'plain';
    const heroSrc = `icons/${lk.icon ? 'icon-' + lk.icon : 'main'}.png`; if ($('sparkBig') && !AV.hero) $('sparkBig').innerHTML = `<img class="hero-img" src="${heroSrc}" alt="">`;
    const logo = $('logoIcon'); if (logo) logo.innerHTML = `<img class="logo-img" src="icons/${lk.icon ? 'icon-' + lk.icon : 'main'}.png" alt="">`;
    if (api.appVersion && $('snavVer') && !$('snavVer').textContent) api.appVersion().then((v) => { $('snavVer').textContent = 'Jarvis v' + v; });
    if (api.setZoom) api.setZoom({ sm: 0.92, md: 1, lg: 1.12 }[S.settings.fontSize] || 1);
    const a = ACCENTS[S.settings.accent] || ACCENTS.violet;
    const lc = S.settings.look || {};
    document.documentElement.style.setProperty('--accent', lc.color || a[0]); document.documentElement.style.setProperty('--accent2', lc.color || a[1]);
    document.body.style.fontFamily = { serif: 'Georgia, serif', mono: 'Consolas, monospace', system: '"Segoe UI", sans-serif' }[lc.font] || '';
    document.documentElement.classList.toggle('side-right', lc.side === 'right'); applyBrand();
    if (!SW) syncAvatars();
  }

  function renderChrome() {
    const p = activeProvider();
    const auto = !!(S.settings.auto && S.settings.auto.enabled);
    if (auto) {
      const n = eligibleCount();
      $('pillText').textContent = n ? `Авто-режим · моделей: ${n}` : 'Авто-режим · проверьте модели';
      $('pillDot').className = 'dot' + (n ? ' ok' : '');
    } else {
      $('pillText').textContent = p && p.model ? `${p.name} · ${p.model}` : 'Выберите модель';
      $('pillDot').className = 'dot' + (p && p.connected ? ' ok' : p && p.connected === false ? ' bad' : '');
    }
    $('autoChip').classList.toggle('on', auto);
    $('wsLabel').textContent = (S.workspace || '').split(/[\\/]/).filter(Boolean).pop() || S.workspace || 'папка';
    $('wsChip').title = 'Рабочая папка агента: ' + S.workspace;
    $('accessLabel').textContent = S.settings.access === 'readonly' ? 'Только чтение' : S.settings.fullAutonomy ? 'Без вопросов' : 'Полный доступ';
    $('accessChip').classList.toggle('danger', !!S.settings.fullAutonomy && S.settings.access !== 'readonly');
    applyBrand();
    const needProvider = !auto && (!p || !p.model);
    $('welcomeConnect').hidden = !needProvider;
    const own = (S.settings.providers || []).filter((x) => !x.builtin && x.connected !== false), fp = (S.settings.providers || []).find((x) => x.builtin), wf = $('welcomeFree');
    if (wf) {
      wf.hidden = !!own.length || !fp;
      if (fp) { const ms = fp.models || [], ok = ms.filter((x) => x.check && x.check.ok), tl = ok.filter((x) => x.check.tools);
        wf.textContent = (ok.length ? `Без ключей сейчас доступно моделей: ${ok.length}, из них умеют управлять ПК: ${tl.length}. ` : `Без ключей доступен бесплатный пул моделей${ms.length ? ' (' + ms.length + ')' : ''}. `)
          + 'Подходит для вопросов, текста, кода и простых действий. Лимиты бесплатных сервисов не фиксированы: при перегрузке Jarvis сам меняет модель. Для долгих задач подключите свой провайдер.'; }
    }
    $('welcomeSub').textContent = needProvider
      ? 'Сначала подключите провайдера: выберите его, вставьте ключ или войдите через браузер — и модель выберется сама.'
      : 'Опишите задачу — агент выполнит её на вашем ПК шаг за шагом и спросит разрешение на каждое опасное действие.';
    setStatus();
  }

  let statusBase = '', statusSince = 0, statusTimer = null;
  function tickStatus() {
    const s = Math.round((Date.now() - statusSince) / 1000);
    $('statusText').textContent = (statusBase || 'Работаю…') + (s >= 5 ? ` · ${s} с` : '');
  }
  function setStatus(text, kind) {
    if ($('composer')) $('composer').classList.toggle('busy', !!S.running);
    const busy = !!S.running;
    $('sdot').className = 'sdot' + (kind ? ' ' + kind : busy ? ' busy' : ' ok');
    if (text) { statusBase = text; statusSince = Date.now(); }
    if (busy) { if (!statusTimer) { statusSince = statusSince || Date.now(); statusTimer = setInterval(tickStatus, 1000); } tickStatus(); }
    else { clearInterval(statusTimer); statusTimer = null; statusBase = ''; $('statusText').textContent = text || 'Готов'; }
    const send = $('sendBtn');
    send.className = 'send' + (busy ? ' stop' : '');
    send.innerHTML = ico(busy ? 'stop' : 'send', 18);
    send.title = busy ? 'Остановить (Esc)' : 'Отправить (Enter)';
    if ($('pauseBtn')) resumeUi();
  }

  // ---------- чаты ----------
  function renderChats() {
    const box = $('chats'); box.innerHTML = '';
    const q = ($('chatSearch') ? $('chatSearch').value : '').trim().toLowerCase();
    const list = S.chats.filter((c) => !c.agent && (!q || String(c.title).toLowerCase().includes(q)));
    if (!q && S.chat && S.chat.history.length && !list.some((c) => c.id === S.chat.id)) list.unshift({ id: S.chat.id, title: S.chat.title, draft: true });
    if (!list.length) box.append(h('div', { class: 'empty-chats' }, 'Пока нет чатов'));
    for (const c of list) {
      box.append(h('div', { class: 'citem' + (c.id === S.chatId ? ' active' : ''), onclick: () => openChat(c.id) },
        h('span', {}, c.id === S.chatId && S.chat ? S.chat.title : c.title),
        S.running === c.id ? h('i', { class: 'busy' }) : null,
        h('button', { class: 'del', title: 'Удалить чат', html: ico('trash', 14), onclick: async (e) => { e.stopPropagation(); await removeChat(c.id); } })));
    }
  }
  async function newChat() {
    if (S.chat && !S.chat.history.length) { S.chatId = S.chat.id; renderFeed(); $('input').focus(); return; }
    S.chat = await api.newChat(); S.chatId = S.chat.id;
    renderChats(); renderFeed(); $('input').focus();
  }
  async function openChat(id) {
    if (id === S.chatId && S.chat) return;
    const c = await api.getChat(id);
    if (!c) { toast('Чат не найден'); return; }
    S.chat = c; S.chatId = id; renderChats(); renderFeed();
  }
  async function removeChat(id) {
    S.chats = await api.deleteChat(id);
    if (S.chatId === id) { S.chat = null; S.chatId = null; if (S.chats.length) await openChat(S.chats[0].id); else await newChat(); }
    renderChats();
  }

  // ---------- лента ----------
  function summaryOf(args) {
    let a = {}; try { a = JSON.parse(args || '{}'); } catch { /* пусто */ }
    const s = a.command || a.path || a.url || a.pattern || a.query || a.message || a.text || a.keys || a.title || (a.x != null ? `(${a.x}, ${a.y})` : '');
    return String(s).replace(/\s+/g, ' ').slice(0, 90);
  }
  const TOOL_LABELS = { run_command: 'Команда', read_file: 'Чтение файла', write_file: 'Запись файла', edit_file: 'Правка файла', list_dir: 'Список папки', search_files: 'Поиск по файлам', git_status: 'git status', git_diff: 'git diff', git_commit: 'git commit', git_push: 'git push', web_fetch: 'Загрузка страницы', web_search: 'Поиск в интернете', open_url: 'Открытие ссылки', screenshot: 'Скриншот', click_at: 'Клик мышью', type_text: 'Ввод текста', key_press: 'Нажатие клавиш', list_windows: 'Список окон', focus_window: 'Переключение окна' };
  const STATE_TEXT = { pending: 'ждёт подтверждения', running: 'выполняется…', ok: 'готово', error: 'ошибка', denied: 'отклонено' };

  const fmtTok = (n) => (n < 1000 ? String(n) : (n / 1000).toFixed(n < 10000 ? 1 : 0) + 'k');
  function updateTokens() {
    const c = (S.chat && S.chat.tokens) || { in: 0, out: 0 }, u = S.settings && S.settings.usage && S.settings.usage.date === new Date().toISOString().slice(0, 10) ? S.settings.usage : { in: 0, out: 0 };
    const el = $('tokenCount'); if (!el) return;
    el.textContent = c.in + c.out || u.in + u.out ? `≈ ${fmtTok(c.in + c.out)} токенов в чате · ${fmtTok(u.in + u.out)} сегодня` : '';
    el.title = `Оценка по длине текста (у провайдера счёт может отличаться).\nЧат: отправлено ${c.in}, получено ${c.out}.\nСегодня: отправлено ${u.in}, получено ${u.out}.`;
  }
  function renderFeed() {
    updateTokens();
    const box = $('messages'); box.innerHTML = ''; cards.clear(); S.live = null; att.images = [];
    const hist = S.chat ? S.chat.history : [];
    const results = new Map(hist.filter((m) => m.role === 'tool').map((m) => [m.id, m]));
    for (const m of hist) {
      if (m.role === 'user') box.append(userBubble(m));
      else if (m.role === 'assistant') {
        if (m.text) box.append(decorateAiAvatar(aiActs(h('div', { class: 'msg ai', html: md(m.text) }), m.text)));
        for (const c of m.toolCalls || []) {
          const r = results.get(c.id);
          const state = !r ? 'error' : r.denied ? 'denied' : /^(ERROR|TIMEOUT)/.test(r.text || '') ? 'error' : 'ok';
          const card = makeCard(c.id, c.name, summaryOf(c.args));
          card.update({ state, output: r ? r.text : 'Прервано до выполнения.' });
        }
      }
    }
    $('welcome').hidden = hist.length > 0;
    $('title').textContent = S.chat ? S.chat.title : 'Новый чат';
    renderPins();
    scrollDown(true);
  }
  // «Прилипание» к низу: пока пользователь не прокрутил вверх, лента следует за новыми сообщениями.
  let stick = true;
  function scrollDown(force) {
    if (force) stick = true;
    if (stick) requestAnimationFrame(() => { const c = $('conv'); c.scrollTop = c.scrollHeight; });
  }

  function makeCard(callId, name, summary) {
    const dot = h('i', { class: 'tdot' });
    const stateEl = h('span', { class: 'tstate' });
    const sumEl = h('span', { class: 'tsum' }, summary || '');
    const pre = h('pre', { hidden: true });
    const imgs = h('div');
    const approve = h('div', { class: 'approve', hidden: true });
    const body = h('div', { class: 'tool-b' }, approve, pre, imgs);
    const head = h('div', { class: 'tool-h', onclick: () => el.classList.toggle('open') }, dot, h('span', { class: 'tname' }, TOOL_LABELS[name] || name), sumEl, stateEl, h('span', { class: 'chev', html: ico('chev', 14) }));
    const el = h('div', { class: 'tool s-pending' }, head, body);
    $('messages').append(el);
    const ctl = {
      el,
      update(ev) {
        if (ev.summary) sumEl.textContent = ev.summary;
        if (ev.state) { el.className = el.className.replace(/\bs-\w+/, 's-' + ev.state); stateEl.textContent = STATE_TEXT[ev.state]; if (ev.state !== 'pending') approve.hidden = true; }
        if (ev.output != null && ev.output !== '') { pre.hidden = false; pre.textContent = ev.output.length > 8000 ? ev.output.slice(0, 8000) + '\n… (показано 8000 символов)' : ev.output; }
        if (ev.images && ev.images.length) { imgs.innerHTML = ''; for (const im of ev.images) imgs.append(h('img', { src: `data:${im.mime};base64,${im.b64}`, alt: 'скриншот' })); }
        if (ev.state === 'error') el.classList.add('open');
      },
      ask(ev) {
        approve.hidden = false; approve.innerHTML = '';
        const decide = (d) => { approve.hidden = true; api.approve(callId, d); };
        approve.append(
          h('div', { class: 'ask' }, `Агент хочет выполнить действие (${ev.category}). Разрешить?`),
          h('pre', {}, ev.preview || ''),
          h('div', { class: 'btns' },
            h('button', { class: 'btn primary', onclick: () => decide('once') }, 'Разрешить'),
            ev.noSession ? null : h('button', { class: 'btn', onclick: () => decide('session') }, 'Всегда в этой сессии'),
            h('button', { class: 'btn danger', onclick: () => decide('deny') }, 'Отклонить')));
        el.classList.add('open');
      }
    };
    cards.set(callId, ctl);
    return ctl;
  }

  // ---------- несколько агентов: вкладки «Чаты / Агенты», общий трей подтверждений ----------
  S.runs = new Set(); S.pend = new Map(); S.view = 'chats'; S.agentStatus = {};
  // «Стоп» срабатывает всегда: интерфейс освобождается сразу, а главный процесс принудительно закрывает зависшую задачу
  function stopChat(pause) {
    const id = S.chatId; stopSpeak();
    S.paused = S.paused || {}; if (pause) S.paused[id] = true; else delete S.paused[id];
    api.stop({ chatId: id }).catch(() => {}); S.runs.delete(id); finishLive(); syncRunning(); refreshAgents();
    for (const [k, p] of [...S.pend]) if (p.chatId === id) S.pend.delete(k); renderTray(); resumeUi();
  }
  function resumeUi() {
    const run = !!S.running, paused = !!(S.paused && S.paused[S.chatId]);
    $('pauseBtn').hidden = !run; $('resumeBtn').hidden = run || !paused;
  }
  function syncRunning() { S.running = S.runs.has(S.chatId) ? S.chatId : null; setStatus(); const n = S.runs.size, b = $('agentsBadge'); if (b) { b.hidden = !n; b.textContent = n; } }
  let agRaf = 0; const refreshAgents = () => { if (S.view === 'agents' && !agRaf) agRaf = setTimeout(() => { agRaf = 0; renderAgents(); }, 150); };
  function renderTray() {
    const t = $('tray'); t.innerHTML = ''; t.hidden = !S.pend.size;
    for (const [callId, p] of S.pend) {
      const ag = (S.chats.find((c) => c.id === p.chatId) || {}).title || 'Агент';
      t.append(h('div', { class: 'tray-item' }, h('div', { class: 'tray-h' }, h('b', {}, ag), ` просит разрешение: ${p.name}`), h('pre', {}, String(p.preview || '').slice(0, 300)),
        h('div', { class: 'btns' }, h('button', { class: 'btn primary', onclick: () => { api.approve({ callId, decision: 'once' }); S.pend.delete(callId); renderTray(); } }, 'Разрешить'),
          h('button', { class: 'btn danger', onclick: () => { api.approve({ callId, decision: 'deny' }); S.pend.delete(callId); renderTray(); } }, 'Нет'))));
    }
  }
  function setView(v) {
    S.view = v; $('conv').hidden = v !== 'chats'; document.querySelector('.composer-wrap').hidden = v !== 'chats';
    $('agentsView').hidden = v !== 'agents'; $('schedView').hidden = v !== 'sched';
    $('tabChats').classList.toggle('on', v === 'chats'); $('tabAgents').classList.toggle('on', v === 'agents'); $('tabSched').classList.toggle('on', v === 'sched');
    $('title').hidden = v !== 'chats'; document.querySelector('.tools').hidden = v !== 'chats';
    if (v === 'agents') renderAgents(); if (v === 'sched') renderSched();
  }
  const provOptions = () => [['', 'Как выбрано в чате']].concat((S.settings.providers || []).filter((p) => p.connected !== false && p.model).map((p) => [p.id + '|' + p.model, `${p.name} · ${p.model}`]));
  const provSelect = (cur) => { const s = h('select', { class: 'ctl' }, ...provOptions().map(([v, t]) => h('option', { value: v }, t))); s.value = cur || ''; return s; };
  const splitProv = (v) => { const [providerId, ...m] = String(v || '').split('|'); return { providerId: providerId || '', model: m.join('|') }; };
  async function sendToAgent(id, text) {
    S.runs.add(id); syncRunning(); refreshAgents();
    const r = await api.send({ chatId: id, text });
    if (!r.ok) { S.runs.delete(id); syncRunning(); toast(r.error); refreshAgents(); }
  }
  // Экран агентов: слева список (поиск, группы), справа выбранный агент (настройки, история, чат)
  const AG = { sel: '', q: '', drafts: {}, built: null, histKey: '' };
  const agList = () => S.chats.filter((c) => c.agent);
  const paused = () => (S.paused = S.paused || {});
  function agStop(id, pause) {
    if (pause) paused()[id] = true; else delete paused()[id];
    api.stop({ chatId: id }).catch(() => {}); S.runs.delete(id); syncRunning(); renderAgents();
  }
  async function agSend(id, text) { delete paused()[id]; await sendToAgent(id, text); AG.histKey = ''; renderAgents(); }
  const agResume = (id) => agSend(id, 'Продолжай с того места, где остановился.');
  function renderAgents() {
    const box = $('agentsView');
    if (!box.querySelector('.ag-split')) {
      box.innerHTML = ''; AG.built = null;
      const search = h('input', { class: 'ctl ag-search', placeholder: 'Поиск агента…', value: AG.q, oninput: (e) => { AG.q = e.target.value; renderAgList(); } });
      box.append(h('div', { class: 'ag-split' }, h('aside', { class: 'ag-side' }, search, h('div', { class: 'ag-btns ag-all' }), h('div', { class: 'ag-list' })), h('div', { class: 'ag-detail' })));
    }
    if (AG.sel && !agList().some((c) => c.id === AG.sel)) AG.sel = '';
    renderAgList(); renderAgDetail();
  }
  function renderAgList() {
    const box = $('agentsView'), q = AG.q.trim().toLowerCase(), all = agList(), maxA = S.settings.maxAgents || 3;
    const acts = box.querySelector('.ag-all'); acts.innerHTML = '';
    const waiting = all.filter((c) => paused()[c.id]);
    acts.append(...[h('button', { class: 'btn sm', onclick: () => openAgentDialog() }, '＋ Агент'),
      waiting.length ? h('button', { class: 'btn sm primary', onclick: async () => { for (const c of waiting.slice(0, Math.max(0, maxA - S.runs.size))) await agResume(c.id); } }, 'Запустить всех') : null,
      S.runs.size ? h('button', { class: 'btn sm', onclick: () => { for (const id of [...S.runs]) if (all.some((c) => c.id === id)) agStop(id, true); } }, 'Пауза всех') : null,
      S.runs.size ? h('button', { class: 'btn sm danger', onclick: () => { api.stop({}); S.runs.clear(); S.paused = {}; syncRunning(); renderAgents(); } }, 'Стоп всех') : null].filter(Boolean));
    const list = box.querySelector('.ag-list'); list.innerHTML = '';
    list.append(h('button', { class: 'ag-item' + (!AG.sel ? ' on' : ''), onclick: () => { AG.sel = ''; renderAgents(); } }, h('b', {}, '★ Главная задача'), h('span', { class: 'd' }, `Работают: ${S.runs.size} из ${maxA}`)));
    const found = all.filter((c) => !q || `${c.agent.name} ${c.agent.role} ${c.agent.group || ''}`.toLowerCase().includes(q))
      .sort((a, b) => String(a.agent.group || '').localeCompare(String(b.agent.group || '')) || (b.agent.main - a.agent.main) || b.updated - a.updated);
    let group = null;
    for (const c of found) {
      const g = c.agent.group || 'Без группы';
      if (g !== group) { group = g; list.append(h('div', { class: 'ag-group' }, g)); }
      const run = S.runs.has(c.id);
      list.append(h('button', { class: 'ag-item' + (AG.sel === c.id ? ' on' : ''), onclick: () => { AG.sel = c.id; renderAgents(); } },
        h('div', { class: 'ag-title' }, h('i', { class: 'ag-dot' + (run ? ' on' : '') }), h('b', {}, c.agent.name), c.agent.main ? h('span', { class: 'free' }, 'главный') : null),
        h('span', { class: 'd' }, run ? (S.agentStatus[c.id] || 'Работает…') : paused()[c.id] ? 'На паузе' : 'Готов')));
    }
  }
  function renderAgDetail() {
    const pane = $('agentsView').querySelector('.ag-detail'), c = agList().find((x) => x.id === AG.sel);
    if (AG.built !== (c ? c.id : '')) { AG.built = c ? c.id : ''; AG.histKey = ''; pane.innerHTML = ''; if (c) buildAgent(pane, c); else buildMain(pane); }
    if (c) updateAgent(pane, c);
  }
  function buildMain(pane) {
    const task = h('textarea', { class: 'ctl', rows: 4, placeholder: 'Опишите большую задачу: главный агент разобьёт её на части и раздаст помощникам…', oninput: (e) => { AG.drafts.main = e.target.value; } });
    task.value = AG.drafts.main || '';
    const mainA = agList().find((c) => c.agent.main), mainProv = provSelect(mainA && mainA.agent.providerId ? mainA.agent.providerId + '|' + mainA.agent.model : '');
    pane.append(h('div', { class: 'ag-main' }, h('div', { class: 't' }, 'Главная задача'), task,
      h('div', { class: 'ag-row' }, h('div', { class: 'field', style: 'flex:1;margin:0' }, h('label', {}, 'Модель главного агента'), mainProv),
        h('button', { class: 'btn primary', onclick: async () => {
          const text = task.value.trim(); if (!text) return toast('Опишите задачу');
          const cur = agList().find((c) => c.agent.main); let id = cur && !S.runs.has(cur.id) ? cur.id : null;
          if (!id) { const r = await api.agentCreate({ name: 'Главный агент', main: true, ...splitProv(mainProv.value) }); S.chats = r.chats; id = r.id; }
          else if (mainProv.value) await api.agentUpdate({ id, ...splitProv(mainProv.value) });
          AG.drafts.main = ''; AG.sel = id; await agSend(id, text);
        } }, 'Запустить главного агента'))));
  }
  function buildAgent(pane, c) {
    const a = c.agent, id = c.id;
    const name = h('input', { class: 'ctl', value: a.name }), role = h('input', { class: 'ctl', value: a.role || '' }), group = h('input', { class: 'ctl', value: a.group || '', placeholder: 'Например: Работа' });
    const prov = provSelect(a.providerId ? a.providerId + '|' + a.model : '');
    const field = (t, el) => h('div', { class: 'field' }, h('label', {}, t), el);
    const task = h('textarea', { class: 'ctl', rows: 2, placeholder: 'Сообщение агенту (Enter — отправить)', oninput: (e) => { AG.drafts[id] = e.target.value; },
      onkeydown: (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } } });
    task.value = AG.drafts[id] || '';
    const submit = async () => { const t = task.value.trim(); if (!t) return; if (S.runs.has(id)) return toast('Агент ещё работает'); task.value = ''; AG.drafts[id] = ''; await agSend(id, t); };
    pane.append(h('div', { class: 'ag-form' }, field('Имя', name), field('Роль', role), field('Группа', group), field('Модель', prov)),
      h('div', { class: 'ag-btns' }, h('button', { class: 'btn sm primary', onclick: async () => { S.chats = await api.agentUpdate({ id, name: name.value, role: role.value, group: group.value, ...splitProv(prov.value) }); toast('Сохранено'); renderAgents(); } }, 'Сохранить'),
        h('button', { class: 'btn sm', onclick: async () => { const r = await api.agentCreate({ name: name.value + ' (копия)', role: role.value, group: group.value, ...splitProv(prov.value) }); S.chats = r.chats; AG.sel = r.id; renderAgents(); } }, 'Копия'),
        h('button', { class: 'btn sm', onclick: async () => { if (!confirm('Удалить агента «' + a.name + '» и его историю?')) return; S.runs.delete(id); delete paused()[id]; S.chats = await api.deleteChat(id); AG.sel = ''; syncRunning(); renderAgents(); } }, 'Удалить'),
        h('span', { class: 'ag-run' })),
      h('div', { class: 'ag-hist' }),
      h('div', { class: 'ag-row' }, task, h('button', { class: 'btn primary', onclick: submit }, 'Отправить')));
  }
  async function updateAgent(pane, c) {
    const id = c.id, run = S.runs.has(id), ctl = pane.querySelector('.ag-run'); ctl.innerHTML = '';
    if (run) ctl.append(h('button', { class: 'btn sm', onclick: () => agStop(id, true) }, 'Пауза'), h('button', { class: 'btn sm danger', onclick: () => agStop(id, false) }, 'Стоп'));
    else if (paused()[id]) ctl.append(h('button', { class: 'btn sm primary', onclick: () => agResume(id) }, 'Продолжить'));
    const key = `${id}|${run}|${c.updated}|${S.agentStatus[id] || ''}`; if (key === AG.histKey) return; AG.histKey = key;
    const chat = await api.getChat(id); if (AG.sel !== id) return;
    const box = pane.querySelector('.ag-hist'); if (!box) return; box.innerHTML = '';
    for (const m of (chat && chat.history) || []) {
      if (!m.text || (m.role !== 'user' && m.role !== 'assistant')) continue;
      const el = h('div', { class: 'msg ' + (m.role === 'user' ? 'user' : 'ai') });
      if (m.role === 'user') el.textContent = m.text; else el.innerHTML = md(m.text);
      box.append(el);
    }
    if (!box.children.length) box.append(h('div', { class: 'hint' }, 'История пуста. Напишите агенту первое задание.'));
    if (run) box.append(h('div', { class: 'note' }, S.agentStatus[id] || 'Работает…'));
    box.scrollTop = box.scrollHeight;
  }
  // ---------- расписание: отложенные и повторяющиеся задания ----------
  S.sched = [];
  const schedBadge = () => { const n = S.sched.filter((x) => x.enabled).length, el = $('schedBadge'); if (el) { el.hidden = !n; el.textContent = n; } };
  const fmtDt = (t) => (t ? new Date(t).toLocaleString('ru-RU', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
  function renderSched() {
    const box = $('schedView'); box.innerHTML = '';
    box.append(h('div', { class: 'ag-head' }, h('div', {}, h('h2', {}, 'Расписание'), h('div', { class: 'd' }, 'Отложенные и повторяющиеся задания: в нужное время Jarvis сам запустит агента с заданием. Работает, пока приложение открыто (можно свернуть). Если оно было закрыто, разовое задание выполнится при следующем запуске (если прошло меньше 12 часов). Опасные действия без включённого режима «без вопросов» будут ждать вашего разрешения.')),
      h('button', { class: 'btn primary', onclick: () => openSchedDialog() }, '＋ Новый таймер')));
    if (!S.sched.length) box.append(h('div', { class: 'hint' }, 'Таймеров пока нет. Нажмите «Новый таймер» или скажите агенту в чате: «в 17:00 включи …», «каждый день в 10:00 публикуй пост в канал».'));
    const grid = h('div', { class: 'ag-grid' });
    for (const x of S.sched) {
      const chat = x.chatId && S.chats.find((c) => c.id === x.chatId);
      grid.append(h('div', { class: 'ag-card' + (x.status === 'выполняется' ? ' run' : '') },
        h('div', { class: 'ag-title' }, h('b', {}, x.title), h('span', { class: 'free' }, x.desc)),
        h('div', { class: 'd ag-role' }, x.task),
        h('div', { class: 'd' }, x.enabled ? 'Следующий запуск: ' + fmtDt(x.next) : 'Выключено'),
        x.lastRun ? h('div', { class: 'd' }, `Запусков: ${x.runs || 0} · последний ${fmtDt(x.lastRun)}${x.status ? ' · ' + x.status : ''}`) : null,
        x.lastResult ? h('div', { class: 'd ag-role', title: x.lastResult }, 'Итог: ' + x.lastResult) : null,
        h('div', { class: 'ag-btns' }, sSwitch(!!x.enabled, async (v) => { S.sched = await api.schedToggle({ id: x.id, enabled: v }); renderSched(); schedBadge(); }),
          h('button', { class: 'btn sm primary', onclick: async () => { const r = await api.schedRun(x.id); S.sched = r.list; if (!r.ok) toast(r.error); renderSched(); } }, 'Запустить сейчас'),
          chat ? h('button', { class: 'btn sm', onclick: () => { setView('chats'); openChat(chat.id); } }, 'Открыть чат') : null,
          h('button', { class: 'btn sm', onclick: async () => { if (confirm('Удалить таймер «' + x.title + '»?')) { S.sched = await api.schedDelete(x.id); renderSched(); schedBadge(); } } }, 'Удалить'))));
    }
    box.append(grid);
  }
  function openSchedDialog() {
    const title = h('input', { class: 'ctl', placeholder: 'Название, например: Пост в Telegram-канал' }), task = h('textarea', { class: 'ctl', rows: 4, placeholder: 'Что сделать. Пишите полностью: Jarvis выполнит это сам, без уточнений.' });
    let mode = 'daily'; const dt = h('input', { class: 'ctl', type: 'datetime-local' }), tm = h('input', { class: 'ctl', type: 'time', value: '10:00' }), mins = h('input', { class: 'ctl', type: 'number', min: 1, max: 10080, value: 60, style: 'width:110px' });
    const days = [1, 2, 3, 4, 5, 6, 0].map((d) => { const b = h('button', { class: 'chip', type: 'button', onclick: () => { b.classList.toggle('on'); } }, ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'][d]); b.dataset.d = d; return b; });
    const dtBox = h('div', { class: 'field' }, h('label', {}, 'Дата и время'), dt), tmBox = h('div', { class: 'field' }, h('label', {}, 'Время каждый день (дни недели: пусто = все)'), tm, h('div', { class: 'ag-btns', style: 'margin-top:8px' }, ...days)), inBox = h('div', { class: 'field' }, h('label', {}, 'Каждые (минут)'), mins);
    const show = () => { dtBox.hidden = mode !== 'once'; tmBox.hidden = mode !== 'daily'; inBox.hidden = mode !== 'interval'; modeBtns.forEach((b) => b.classList.toggle('on', b.dataset.m === mode)); }; 
    const modeBtns = [['once', 'Один раз'], ['daily', 'Каждый день'], ['interval', 'Через интервал']].map(([m, t]) => { const b = h('button', { class: 'chip', type: 'button', onclick: () => { mode = m; show(); } }, t); b.dataset.m = m; return b; });
    const agentSel = h('select', { class: 'ctl' }, h('option', { value: '' }, 'Новый агент для этого задания (запомнит прошлые запуски)'), ...S.chats.filter((c) => c.agent).map((c) => h('option', { value: c.id }, 'Существующий: ' + c.agent.name)));
    const prov = provSelect(''), ov = h('div', { class: 'overlay', onmousedown: (e) => { if (e.target === ov) ov.remove(); } });
    show();
    ov.append(h('div', { class: 'dlg wide' }, h('h3', {}, 'Новый таймер'), h('div', { class: 'field' }, h('label', {}, 'Название'), title), h('div', { class: 'field' }, h('label', {}, 'Задание'), task),
      h('div', { class: 'ag-btns', style: 'margin:6px 0 10px' }, ...modeBtns), dtBox, tmBox, inBox,
      h('div', { class: 'field' }, h('label', {}, 'Кто выполнит'), agentSel), h('div', { class: 'field' }, h('label', {}, 'Модель (для нового агента)'), prov),
      h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => ov.remove() }, 'Отмена'), h('button', { class: 'btn primary', onclick: async () => {
        const when = mode === 'once' ? { type: 'once', at: dt.value ? new Date(dt.value).getTime() : 0 } : mode === 'daily' ? { type: 'daily', time: tm.value, days: days.filter((b) => b.classList.contains('on')).map((b) => +b.dataset.d) } : { type: 'interval', minutes: +mins.value || 60 };
        const r = await api.schedSave({ title: title.value.trim() || task.value.trim().slice(0, 40), task: task.value, when, agentId: agentSel.value, ...splitProv(prov.value) });
        if (r.error) return toast(r.error); S.sched = r.list; ov.remove(); renderSched(); schedBadge(); toast('Таймер создан');
      } }, 'Создать'))));
    document.body.append(ov); title.focus();
  }
  function openAgentDialog() {
    const name = h('input', { class: 'ctl', placeholder: 'Например: Исследователь' }), role = h('input', { class: 'ctl', placeholder: 'Роль одной фразой: «ищешь в интернете и сжато докладываешь»' });
    const prov = provSelect(''), task = h('textarea', { class: 'ctl', rows: 3, placeholder: 'Задание (можно пусто и дать позже)' }), ov = h('div', { class: 'overlay', onmousedown: (e) => { if (e.target === ov) ov.remove(); } });
    ov.append(h('div', { class: 'dlg wide' }, h('h3', {}, 'Новый агент'),
      h('div', { class: 'field' }, h('label', {}, 'Имя'), name), h('div', { class: 'field' }, h('label', {}, 'Роль'), role), h('div', { class: 'field' }, h('label', {}, 'Провайдер и модель'), prov), h('div', { class: 'field' }, h('label', {}, 'Задание'), task),
      h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => ov.remove() }, 'Отмена'),
        h('button', { class: 'btn primary', onclick: async () => {
          const r = await api.agentCreate({ name: name.value || 'Агент', role: role.value, ...splitProv(prov.value) }); S.chats = r.chats; ov.remove();
          if (task.value.trim()) await sendToAgent(r.id, task.value.trim()); renderAgents();
        } }, 'Создать'))));
    document.body.append(ov); name.focus();
  }

  function onAgentEvent(ev) {
    if (ev.live && ev.type !== 'done') return;   // реплики Live-режима показывает его окно
    if (ev.type !== 'done' && ev.type !== 'usage') S.runs.add(ev.chatId);
    if (ev.type === 'status') S.agentStatus[ev.chatId] = ev.text;
    if (ev.type === 'tool' && ev.name) S.agentStatus[ev.chatId] = 'Инструмент: ' + ev.name;
    if (ev.type === 'tool' && ev.callId && S.pend.has(ev.callId) && ev.state !== 'pending' && ev.state !== 'waiting') { S.pend.delete(ev.callId); renderTray(); }
    if (ev.type === 'approval' && (S.view === 'agents' || ev.chatId !== S.chatId)) { S.pend.set(ev.callId, { chatId: ev.chatId, name: ev.name, preview: ev.preview }); renderTray(); }
    if (ev.type === 'done') { for (const [k, p] of [...S.pend]) if (p.chatId === ev.chatId) S.pend.delete(k); renderTray(); }
    refreshAgents();
    if (ev.type === 'done') {
      if (ev.chats) S.chats = ev.chats;
      if (S.chat && ev.chatId === S.chatId) S.chat.title = ev.title || S.chat.title;
      S.runs.delete(ev.chatId); syncRunning(); finishLive();
      if (!ev.live && ev.chatId === S.chatId && S.settings.live && S.settings.live.autoSpeak && S.lastReply) { const t = S.lastReply; S.lastReply = ''; speakChat(t, null); } renderChats(); setStatus(); $('title').textContent = S.chat ? S.chat.title : '';
      if (ev.chatId === S.chatId && AV.phase !== 'error') avSetPhase('done');
      if (S.chat && ev.chatId === S.chatId) api.getChat(S.chatId).then((c) => { if (c && !S.running) S.chat = c; });
      return;
    }
    if (ev.chatId !== S.chatId) { if (S.view !== 'agents') syncRunning(); return; }
    if (ev.type === 'approval' && S.view === 'agents') return;
    switch (ev.type) {
      case 'usage': if (ev.chatId === S.chatId && S.chat) { S.chat.tokens = ev.chatTotal; } S.settings.usage = { date: new Date().toISOString().slice(0, 10), ...ev.day }; updateTokens(); break;
      case 'status': setStatus(ev.text, ev.text.startsWith('Жду') ? 'wait' : undefined); if (ev.text.startsWith('Жду')) avSetPhase('approval'); else avSetPhase('thinking'); break;
      case 'assistant-start': S.live = { text: '', el: decorateAiAvatar(h('div', { class: 'msg ai cursor' })) }; $('messages').append(S.live.el); avSetPhase('speaking'); scrollDown(); break;
      case 'assistant-delta':
        if (!S.live) break;
        S.live.text += ev.text;
        if (!S.live.raf) S.live.raf = requestAnimationFrame(() => { if (S.live) { S.live.raf = 0; S.live.el.innerHTML = md(S.live.text); decorateAiAvatar(S.live.el); scrollDown(); } });
        break;
      case 'assistant-end': if (S.live) { S.live.el.classList.remove('cursor'); S.live.el.innerHTML = md(ev.text || S.live.text); decorateAiAvatar(S.live.el); aiActs(S.live.el, ev.text || S.live.text); S.lastReply = ev.text || S.live.text; S.live = null; scrollDown(); } break;
      case 'tool': { const c = cards.get(ev.callId) || makeCard(ev.callId, ev.name, ev.summary); c.update(ev); if (ev.state === 'running' || ev.state === 'pending') avSetPhase('working'); else if (ev.state === 'error') avSetPhase('error'); else avSetPhase('thinking'); scrollDown(); break; }
      case 'approval': { const c = cards.get(ev.callId); if (c) c.ask(ev); avSetPhase('approval'); scrollDown(true); break; }
      case 'model': $('messages').append(h('div', { class: 'note autonote' }, `⟳ ${ev.label}${ev.reason ? ' — ' + ev.reason : ''}`)); scrollDown(); break;
      case 'error': $('messages').append(h('div', { class: 'msg err' }, 'Ошибка: ' + ev.text, h('div', { class: 'errbtns' },
        h('button', { class: 'btn sm primary', onclick: continueRun }, 'Продолжить'), h('button', { class: 'btn sm', onclick: retryRun }, 'Повторить')))); setStatus('Ошибка', 'bad'); avSetPhase('error'); scrollDown(true); break;
      case 'limit': $('messages').append(h('div', { class: 'msg err' }, `Достигнут лимит шагов (${ev.steps}). Задачу можно продолжить с того же места.`, h('div', { class: 'errbtns' }, h('button', { class: 'btn sm primary', onclick: continueRun }, 'Продолжить')))); avSetPhase('error'); scrollDown(true); break;
    }
    $('welcome').hidden = true;
  }
  function finishLive() { if (S.live) { S.live.el.classList.remove('cursor'); S.live = null; } }

  // ---------- отправка ----------
  async function sendMessage() {
    if (S.running) { toast('Агент ещё работает: дождитесь ответа или нажмите «Стоп» (Esc)'); return; }
    const input = $('input'); let text = input.value.trim();
    const imgs = att.images.slice();
    if (!text && !imgs.length) return;
    const p = activeProvider();
    const auto = !!(S.settings.auto && S.settings.auto.enabled);
    if (!(p && p.model) && !(auto && eligibleCount())) { openSettings('providers'); toast('Сначала подключите провайдера и выберите модель'); return; }
    if (!S.chat) await newChat();
    S.runs.add(S.chatId); S.running = S.chatId;                       // до await: событие «done» может прийти раньше ответа
    const r = await api.send({ chatId: S.chatId, text, images: imgs });
    if (!r.ok) { S.runs.delete(S.chatId); S.running = null; setStatus(); toast(r.error); return; }
    pushHistory(text);
    input.value = ''; autoGrow(); att.images = []; renderPins();
    if (p && p.presetId === 'orbit' && !auto) { try { if (!localStorage.getItem('orbitNote')) { localStorage.setItem('orbitNote', '1'); toast('Jarvis Free — публичный бесплатный сервис без ключа: не отправляйте пароли и личные данные. Для надёжной работы подключите свой ключ.'); } } catch { /* нет localStorage */ } }
    S.chat.history.push(imgs.length ? { role: 'user', text, images: imgs } : { role: 'user', text }); S.chat.title = r.title;
    $('messages').append(userBubble({ text, images: imgs }));
    $('welcome').hidden = true; $('title').textContent = r.title;
    renderChats(); setStatus('Думаю…'); scrollDown(true);
  }
  // История ввода: стрелки ↑/↓ листают прежние сообщения, как в терминале.
  const HKEY = 'orbitInputHistory';
  let hist = []; try { hist = JSON.parse(localStorage.getItem(HKEY) || '[]'); } catch { hist = []; }
  let hIdx = -1, hDraft = '', hSetting = false;
  function pushHistory(t) {
    if (!t) return;
    hist = hist.filter((x) => x !== t); hist.push(t); if (hist.length > 100) hist.shift();
    try { localStorage.setItem(HKEY, JSON.stringify(hist)); } catch { /* нет localStorage */ }
    hIdx = -1;
  }
  function setInput(v) { hSetting = true; const t = $('input'); t.value = v; autoGrow(); t.setSelectionRange(v.length, v.length); hSetting = false; }
  // true — клавиша обработана
  function historyKey(e) {
    if (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return false;
    const t = $('input');
    const recalled = hIdx !== -1 && t.value === hist[hIdx];
    if (e.key === 'ArrowUp') {
      const firstLine = !t.value.slice(0, t.selectionStart).includes('\n');
      if (!hist.length || !(firstLine || recalled)) return false;
      if (hIdx === -1) { hDraft = t.value; hIdx = hist.length - 1; } else hIdx = Math.max(0, hIdx - 1);
      setInput(hist[hIdx]); return true;
    }
    if (e.key === 'ArrowDown') {
      const lastLine = !t.value.slice(t.selectionEnd).includes('\n');
      if (hIdx === -1 || !(lastLine || recalled)) return false;
      if (hIdx < hist.length - 1) { hIdx++; setInput(hist[hIdx]); } else { hIdx = -1; setInput(hDraft); }
      return true;
    }
    return false;
  }
  function continueRun() { if (S.running) return toast('Агент ещё работает'); $('input').value = 'Продолжай с того места, где остановился.'; autoGrow(); sendMessage(); }
  function retryRun() {
    if (S.running) return toast('Агент ещё работает');
    const last = [...((S.chat && S.chat.history) || [])].reverse().find((m) => m.role === 'user');
    if (!last) return; $('input').value = last.text; autoGrow(); sendMessage();
  }
  function autoGrow() { const t = $('input'); t.style.height = 'auto'; t.style.height = Math.min(200, t.scrollHeight) + 'px'; }

  // ---------- меню выбора модели ----------
  function closeMenu() { $('menu').hidden = true; }
  function placeMenu(rect, above) {
    const m = $('menu'); m.hidden = false;
    m.style.left = m.style.right = m.style.top = m.style.bottom = 'auto';
    if (above) { m.style.left = Math.max(8, Math.min(rect.left, innerWidth - 340)) + 'px'; m.style.bottom = innerHeight - rect.top + 8 + 'px'; }
    else { m.style.top = rect.bottom + 8 + 'px'; m.style.right = innerWidth - rect.right + 'px'; }
  }
  function openModelMenu() {
    const m = $('menu'); m.innerHTML = '';
    const p = activeProvider(); const auto = !!(S.settings.auto && S.settings.auto.enabled);
    m.append(h('button', { class: auto ? 'on' : '', onclick: async () => { closeMenu(); await toggleAuto(); } },
      h('span', { html: ico('star', 14) }), h('span', { class: 'm' }, auto ? 'Авто-режим включён — выключить' : 'Включить авто-режим (сам выберет модель)')), h('hr'));
    m.append(h('div', { class: 'mh' }, 'Уровень рассуждения'),
      h('div', { class: 'rrow' }, ...[['auto', 'Авто'], ['off', 'Выкл'], ['low', 'Низкий'], ['medium', 'Средний'], ['high', 'Высокий']].map(([v, t]) =>
        h('button', { class: S.settings.reasoning === v ? 'on' : '', onclick: async () => { S.settings = (await api.setSettings({ reasoning: v })).settings; openModelMenu(); } }, t))), h('hr'));
    const connected = S.settings.providers.filter((x) => x.hasKey || !(S.presets.find((pr) => pr.id === x.presetId) || {}).needsKey);
    if (!connected.length) m.append(h('div', { class: 'mh' }, 'Провайдеры не подключены'));
    for (const pr of connected) {
      m.append(h('div', { class: 'mh' }, pr.name + (pr.connected === false ? ' — нет связи' : '')));
      const good = (pr.models || []).filter((x) => x.check && x.check.ok);
      const list = good.length ? good : (pr.model ? [{ id: pr.model }] : []);
      for (const mod of list.slice(0, 25)) {
        m.append(h('button', { class: !auto && p && p.id === pr.id && pr.model === mod.id ? 'on' : '', onclick: async () => {
          S.settings = (await api.setSettings({ auto: { enabled: false } })).settings;
          S.settings = await api.setActive({ id: pr.id, model: mod.id }); closeMenu(); renderChrome(); } },
        h('span', { class: 'dot ok' }), h('span', { class: 'm' }, mod.id), mod.check && mod.check.tools ? h('span', { class: 'hint ok', style: 'margin:0 0 0 auto' }, 'инструменты') : null));
      }
    }
    m.append(h('hr'), h('button', { onclick: () => { closeMenu(); openSettings('providers'); } }, 'Управление провайдерами и моделями…'));
    placeMenu($('modelPill').getBoundingClientRect(), false);
  }

  // ---------- вложения, закреплённое, голос ----------
  const att = { images: [] };      // картинки к следующему сообщению
  const PIN_GLYPH = { file: '▤', folder: '▣', url: '⌁', note: '✎' };

  // Копирование: сначала системный буфер через главный процесс (с проверкой), потом запасные способы
  async function copyToClipboard(text) {
    text = String(text ?? ''); let ok = false;
    try { ok = !!(await api.copyText(text)); } catch { /* пробуем дальше */ }
    if (!ok) { try { await navigator.clipboard.writeText(text); ok = true; } catch { /* дальше */ } }
    if (!ok) { try { const ta = document.createElement('textarea'); ta.value = text; ta.style.cssText = 'position:fixed;left:-9999px;opacity:0'; document.body.append(ta); ta.select(); ok = document.execCommand('copy'); ta.remove(); } catch { ok = false; } }
    return ok;
  }
  const copyDone = async (text, msg = 'Скопировано') => toast((await copyToClipboard(text)) ? msg : 'Не удалось скопировать: буфер занят другой программой (например, удалённым доступом). Попробуйте ещё раз.');

  // Озвучка ответов в обычном чате: кнопка у сообщения и автоматический режим
  const SP = { audio: null, gen: 0 };
  const speechText = (t) => String(t || '').replace(/```[\s\S]*?```/g, ' ').replace(/`([^`]+)`/g, '$1').replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, ' ').replace(/[#>*_|~]+/g, ' ').replace(/^\s*[-•]\s+/gm, '').replace(/\s+/g, ' ').trim().slice(0, 1800);
  const speechParts = (t, n = 220) => { const out = []; let cur = ''; for (const w of t.split(/(?<=[.!?։…;:])\s+|\s+/)) { if ((cur + ' ' + w).trim().length > n && cur) { out.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); } if (cur) out.push(cur); return out; };
  function stopSpeak() { SP.gen++; if (SP.audio) { try { SP.audio.pause(); } catch { /* ок */ } SP.audio = null; } try { window.speechSynthesis && speechSynthesis.cancel(); } catch { /* ок */ } document.querySelectorAll('.aacts .spk.on').forEach((b) => b.classList.remove('on')); }
  const playBlob = (r, gen) => new Promise((resolve) => {
    const url = URL.createObjectURL(new Blob([r.data], { type: r.mime })), a = new Audio(url); SP.audio = a;
    const fin = (ok) => { URL.revokeObjectURL(url); if (SP.audio === a) SP.audio = null; resolve(ok && gen === SP.gen); };
    a.onended = () => fin(true); a.onerror = () => fin(false); a.play().catch(() => fin(false));
  });
  const winSpeak = (text) => new Promise((resolve) => {
    try {
      const u = new SpeechSynthesisUtterance(text), lg = /[\u0531-\u058F]/.test(text) ? 'hy' : /[\u0400-\u04FF]/.test(text) ? 'ru' : 'en';
      const v = (speechSynthesis.getVoices() || []).find((x) => x.lang.toLowerCase().startsWith(lg)); if (v) u.voice = v; u.lang = (v && v.lang) || { hy: 'hy-AM', ru: 'ru-RU', en: 'en-US' }[lg];
      u.onend = u.onerror = () => resolve(); speechSynthesis.speak(u);
    } catch { resolve(); }
  });
  async function speakChat(text, btn) {
    stopSpeak(); const gen = SP.gen, t = speechText(text); if (!t) return;
    if (btn) btn.classList.add('on');
    const parts = speechParts(t), pre = parts.map((p) => api.ttsSpeak({ text: p }).catch(() => ({ ok: false })));
    for (let i = 0; i < parts.length; i++) {
      if (gen !== SP.gen) return;
      const r = await pre[i]; if (gen !== SP.gen) return;
      if (!(r && r.ok && await playBlob(r, gen)) && gen === SP.gen) await winSpeak(parts[i]);
    }
    if (gen === SP.gen && btn) btn.classList.remove('on');
  }
  function aiActs(el, text) {
    if (!text) return el;
    const spk = h('button', { class: 'spk', title: 'Озвучить ответ', onclick: () => { if (spk.classList.contains('on')) stopSpeak(); else speakChat(text, spk); } }, h('span', { html: '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M3 10v4h4l5 4V6L7 10H3zm13.5 2A4.5 4.5 0 0 0 14 8v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z"/></svg>' }));
    el.append(h('div', { class: 'aacts' }, h('button', { title: 'Копировать ответ', onclick: () => copyDone(text) }, '⧉'), spk));
    return el;
  }
  function userBubble(m) {
    const el = h('div', { class: 'msg user' });
    if (m.images && m.images.length) {
      const row = h('div', { class: 'thumbs' });
      for (const im of m.images) row.append(h('img', { class: 'thumb', src: `data:${im.mime};base64,${im.b64}`, alt: '' }));
      el.append(row);
    } else if (m.imageCount) el.append(h('div', { class: 'imgnote' }, `Изображений: ${m.imageCount} (не сохраняются в истории)`));
    el.append(h('span', {}, m.text || ''));
    el.append(h('div', { class: 'uacts' },
      h('button', { title: 'Копировать', 'data-act': 'copy', onclick: () => copyDone(m.text || '') }, '⧉'),
      h('button', { title: 'Отправить ещё раз', 'data-act': 'repeat', onclick: () => { if (S.running) { toast('Агент ещё работает'); return; } $('input').value = m.text || ''; autoGrow(); sendMessage(); } }, '↻')));
    return el;
  }

  function renderPins() {
    const box = $('pins'); box.innerHTML = '';
    const pins = (S.chat && S.chat.pins) || [];
    for (const p of pins) {
      box.append(h('span', { class: 'pchip', title: (p.path || p.url || p.text || '').slice(0, 300) },
        h('i', {}, PIN_GLYPH[p.type] || '•'), h('span', { class: 'pn' }, p.name),
        h('button', { class: 'px', title: 'Открепить', onclick: () => removePin(p.id) }, '×')));
    }
    att.images.forEach((im, i) => box.append(h('span', { class: 'pchip img', title: im.name || 'изображение' },
      h('img', { src: `data:${im.mime};base64,${im.b64}`, alt: '' }), h('span', { class: 'pn' }, im.name || 'изображение'),
      h('button', { class: 'px', title: 'Убрать', onclick: () => { att.images.splice(i, 1); renderPins(); } }, '×'))));
    box.hidden = !(pins.length || att.images.length);
  }
  async function removePin(id) { if (!S.chat) return; S.chat.pins = await api.pinRemove({ chatId: S.chatId, id }); renderPins(); }
  function takeResult(r) {
    if (!S.chat) return;
    S.chat.pins = r.pins || S.chat.pins || [];
    for (const im of r.images || []) { if (att.images.length < 4) att.images.push(im); else toast('К сообщению можно приложить не больше 4 изображений'); }
    if (r.errors && r.errors.length) toast(r.errors.join('; '));
    renderPins();
  }
  async function addPin(kind, value) {
    if (!S.chat) await newChat();
    takeResult(await api.pinAdd({ chatId: S.chatId, kind, value }));
  }
  async function addPaths(paths) {
    if (!S.chat) await newChat();
    takeResult(await api.pinAddPaths({ chatId: S.chatId, paths }));
  }
  function addImageFile(file) {
    if (att.images.length >= 4) return toast('К сообщению можно приложить не больше 4 изображений');
    if (file.size > 5e6) return toast('Изображение больше 5 МБ');
    const fr = new FileReader();
    fr.onload = () => { att.images.push({ mime: file.type, b64: String(fr.result).split(',')[1], name: file.name || 'изображение' }); renderPins(); };
    fr.readAsDataURL(file);
  }

  function askText(title, placeholder, multiline) {
    return new Promise((resolve) => {
      const input = multiline ? h('textarea', { rows: 5, placeholder }) : h('input', { placeholder });
      const close = (v) => { ov.remove(); resolve(v); };
      const ov = h('div', { class: 'overlay', onmousedown: (e) => { if (e.target === ov) close(null); } },
        h('div', { class: 'dlg' }, h('h3', {}, title), input,
          h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => close(null) }, 'Отмена'),
            h('button', { class: 'btn primary', onclick: () => close(input.value.trim() || null) }, 'Добавить'))));
      document.body.append(ov); input.focus();
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') close(null);
        if (e.key === 'Enter' && (!multiline || e.ctrlKey)) { e.preventDefault(); close(input.value.trim() || null); }
      });
    });
  }

  async function ghSkillFlow() {
    const v = await askText('Навыки с GitHub', 'https://github.com/профиль или /профиль/репозиторий', false); if (!v) return;
    toast('Ищу навыки…'); const r = await api.skillsGhFind(v.trim());
    if (!r.ok) return toast(r.error); if (!r.items.length) return toast('SKILL.md не найден');
    if (!confirm(`Найдено навыков: ${r.items.length}\n\n` + r.items.slice(0, 15).map((x) => `• ${x.name} (${x.repo})`).join('\n') + (r.items.length > 15 ? '\n…' : '') + '\n\nУстановить все?')) return;
    const res = await api.skillsGhInstall(r.items.map((x) => x.i)); toast(`Установлено: ${res.added}` + (res.errors.length ? `. Ошибки: ${res.errors[0]}` : ''));
    if (typeof renderSettings === 'function' && $('settingsBody')) renderSettings();
  }
  async function openSkillsDialog() {
    const sk = await api.skillsList(); const ov = h('div', { class: 'overlay', onmousedown: (e) => { if (e.target === ov) ov.remove(); } });
    const list = h('div', { style: 'display:flex;flex-direction:column;gap:10px;max-height:60vh;overflow:auto' });
    if (!sk.items.length) list.append(h('div', { class: 'hint' }, 'Навыков пока нет. Добавьте в Настройках: ссылка GitHub, ZIP или папка.'));
    for (const x of sk.items) list.append(h('div', { class: 'sec-row' }, h('div', {}, h('div', { class: 't' }, x.name), h('div', { class: 'd' }, x.description || '—')), h('div', { class: 'actions' }, sSwitch(x.enabled, async (v) => { await api.skillsToggle({ id: x.id, enabled: v }); }))));
    ov.append(h('div', { class: 'dlg' }, h('h3', {}, 'Навыки'), list, h('div', { class: 'btns' }, h('button', { class: 'btn primary', onclick: () => ov.remove() }, 'Готово'))));
    document.body.append(ov);
  }

  function openPlusMenu() {
    const m = $('menu'); m.innerHTML = '';
    const item = (glyph, title, hint, fn) => h('button', { onclick: () => { closeMenu(); fn(); } }, h('span', { class: 'g' }, glyph), h('span', {}, title, hint ? h('small', {}, hint) : null));
    m.append(h('div', { class: 'mh' }, 'ДОБАВИТЬ В ЧАТ'),
      item('▤', 'Файл', 'закрепляется: агент видит актуальное содержимое', () => addPin('file')),
      item('▣', 'Папка', 'список файлов закрепляется', () => addPin('folder')),
      item('⌁', 'Ссылка', 'текст страницы закрепляется', async () => { const v = await askText('Закрепить ссылку', 'https://…', false); if (v) addPin('url', v); }),
      item('✎', 'Заметка', 'ваши условия для этого чата', async () => { const v = await askText('Заметка для чата', 'Например: отвечай кратко, проект на C#, не трогай папку bin', true); if (v) addPin('note', v); }),
      item('✦', 'Навыки', 'включить или отключить', () => openSkillsDialog()),
      item('⤓', 'Из GitHub (агент)', 'вставить ссылку на репозиторий — создать промпт или установить', () => openSettings('skills')),
      h('hr'),
      item('▨', 'Изображение', 'только к следующему сообщению', () => addPin('image')),
      h('div', { class: 'mh' }, 'Можно также перетащить файлы в окно или вставить картинку из буфера (Ctrl+V).'));
    placeMenu($('plusBtn').getBoundingClientRect(), true);
  }

  async function toggleAuto() {
    const on = !(S.settings.auto && S.settings.auto.enabled);
    S.settings = (await api.setSettings({ auto: { enabled: on } })).settings; renderChrome();
    const n = eligibleCount();
    toast(on ? (n ? `Авто-режим включён: выбираю из ${n} проверенных моделей` : 'Авто-режим включён, но проверенных моделей нет: откройте провайдера и нажмите «Проверить все»') : 'Авто-режим выключен');
  }

  // Голосовой ввод: запись с микрофона → распознавание у провайдера (Groq/OpenAI) → текст в поле ввода.
  let rec = null, recCancelled = false, recTimer = null;
  function setMic(state) { const b = $('micBtn'); b.className = 'mic' + (state === 'rec' ? ' rec' : state === 'busy' ? ' busy' : ''); b.title = state === 'rec' ? 'Остановить запись' : state === 'busy' ? 'Распознаю…' : 'Голосовой ввод'; }
  function cancelVoice() { if (rec && rec.state === 'recording') { recCancelled = true; rec.stop(); } }
  async function toggleVoice() {
    if (rec && rec.state === 'recording') { rec.stop(); return; }
    if ($('micBtn').classList.contains('busy')) return;
    const info = await api.voiceInfo();
    if (!info.ok) { toast(info.reason); openSettings('general'); return; }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch (e) { toast('Нет доступа к микрофону: ' + (e.message || e.name)); return; }
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'].find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
    const chunks = []; recCancelled = false;
    const base = $('input').value; let busyInterim = false, interimOff = false;
    const joinText = (txt) => (base ? base + (/\s$/.test(base) ? '' : ' ') : '') + txt;
    rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = async () => {
      clearTimeout(recTimer); clearInterval(interimTimer); stream.getTracks().forEach((t) => t.stop());
      const type = (rec && rec.mimeType) || mime || 'audio/webm'; rec = null;
      if (recCancelled) { setMic('idle'); setStatus(); $('input').value = base; $('input').classList.remove('live'); autoGrow(); return; }
      const blob = new Blob(chunks, { type });
      if (blob.size < 1500) { setMic('idle'); setStatus(); toast('Слишком короткая запись'); return; }
      setMic('busy'); $('statusText').textContent = 'Распознаю речь…';
      const r = await api.transcribe({ data: new Uint8Array(await blob.arrayBuffer()), mime: type });
      setMic('idle'); setStatus();
      if (!r.ok) { toast('Не удалось распознать: ' + r.error); return; }
      if (!r.text) { toast('Речь не распознана'); return; }
      const t = $('input'); t.value = joinText(r.text); t.classList.remove('live'); autoGrow(); t.focus();
    };
    let interimTimer = null;
    rec.start(1000); setMic('rec');
    // Текст появляется по мере речи: каждые несколько секунд распознаём всё записанное и показываем в поле.
    interimTimer = setInterval(async () => {
      if (busyInterim || interimOff || !rec || rec.state !== 'recording' || !chunks.length) return;
      busyInterim = true;
      try {
        const blob = new Blob(chunks, { type: rec.mimeType || mime || 'audio/webm' });
        if (blob.size > 1500) {
          const r = await api.transcribe({ data: new Uint8Array(await blob.arrayBuffer()), mime: blob.type });
          if (r.ok && r.text && rec && rec.state === 'recording' && !recCancelled) { const t = $('input'); t.value = joinText(r.text); t.classList.add('live'); autoGrow(); }
          else if (!r.ok && /429|rate/i.test(r.error || '')) interimOff = true;   // лимит провайдера — дальше только итог
        }
      } finally { busyInterim = false; }
    }, window.__voiceInterval || 3500); $('statusText').textContent = 'Идёт запись… нажмите микрофон ещё раз, чтобы закончить (Esc — отмена)';
    recTimer = setTimeout(() => { if (rec && rec.state === 'recording') rec.stop(); }, 120000);
  }

  // ---------- настройки ----------
  const ui = { tab: 'providers', pq: '', sel: null, filter: '', onlyOk: false, draft: {}, checking: null, login: false, watching: null, msg: null };
  const provById = (id) => S.settings.providers.find((p) => p.id === id);
  const presetById = (id) => S.presets.find((x) => x.id === id);
  // ui.sel — id подключённого аккаунта или 'new:<presetId>' для нового
  function selInfo() {
    if (ui.sel && ui.sel.startsWith('new:')) { const preset = presetById(ui.sel.slice(4)); return preset ? { prov: null, preset } : null; }
    const prov = provById(ui.sel);
    return prov ? { prov, preset: presetById(prov.presetId) || presetById('custom') } : null;
  }
  // Настройки — отдельное окно. В главном окне это только команда его открыть; само окно (SW) показывает страницу настроек.
  const SW = location.hash.startsWith('#settings');
  function openSettings(tab, sel) {
    if (!SW) { api.openSettingsWindow({ tab: tab || ui.tab, sel }); if (!window.ORBIT_TEST_INLINE) return; }
    openSettingsHere(tab, sel);
  }
  function openSettingsHere(tab, sel) {
    ui.tab = ({ general: 'agent', extensions: 'skills' }[tab]) || tab || ui.tab;
    if (sel) ui.sel = sel;
    if (!ui.sel || !selInfo()) ui.sel = (activeProvider() || S.settings.providers[0] || {}).id || 'new:openrouter';
    $('settings').hidden = false; renderSettings();
  }
  async function closeSettings() {
    if (AV.preview) { AV.preview.destroy(); AV.preview = null; }
    if (SW) { api.closeWindow(); return; }
    $('settings').hidden = true; api.unwatchClipboard(); ui.watching = null;
    S.settings = (await api.getState()).settings; renderChrome();
  }
  // ---------- общие элементы настроек ----------
  const sRow = (title, desc, control) => h('div', { class: 'sec-row' }, h('div', {}, h('div', { class: 't' }, title), desc ? h('div', { class: 'd' }, desc) : null), control);
  const sSwitch = (checked, on) => h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked, onchange: (e) => on(e.target.checked) }), h('span'));
  const sSeg = (opts, cur, on) => h('div', { class: 'seg' }, ...opts.map(([v, t]) => h('button', { class: cur === v ? 'on' : '', onclick: () => on(v) }, t)));
  const saveSet = async (patch) => { const r = await api.setSettings(patch); S.settings = r.settings; applyLook(); renderChrome(); };

  // ---------- вкладка «Память» ----------
  const memUi = { data: null, edit: null, error: '' };
  async function renderMemory(body) {
    const wrap = h('div', { class: 'secbody' }); body.append(wrap);
    memUi.data = await api.memoryList();
    const d = memUi.data;
    const title = h('input', { class: 'ctl wide', placeholder: 'Коротко: например «Любимый цвет»', value: memUi.edit ? memUi.edit.title : '', disabled: !!memUi.edit });
    const content = h('textarea', { class: 'ctl wide', rows: 3, placeholder: 'Например: синий' }, memUi.edit ? memUi.edit.content : '');
    wrap.append(
      sRow('Память приложения', 'Общая для всех моделей и провайдеров: хранится в Jarvis на вашем компьютере, а не у ИИ. Любая модель получает её в подсказке. В чате можно сказать «запомни, что …» или «забудь …».',
        sSwitch(d.enabled, async (v) => { await saveSet({ memoryEnabled: v }); renderSettings(); })),
      h('h3', { class: 'sh' }, memUi.edit ? `Изменить: ${memUi.edit.title}` : 'Добавить заметку'),
      h('div', { class: 'sec-row' }, h('div', { style: 'display:flex;flex-direction:column;gap:8px;width:100%' }, title, content,
        h('div', { class: 'actions' },
          h('button', { class: 'btn primary', onclick: async () => {
            const r = await api.memorySave({ title: (memUi.edit ? memUi.edit.title : title.value).trim(), content: content.value.trim() });
            if (r.error) { toast(r.error); return; } memUi.edit = null; renderSettings(); toast('Сохранено') } }, memUi.edit ? 'Сохранить изменения' : 'Добавить'),
          memUi.edit ? h('button', { class: 'btn', onclick: () => { memUi.edit = null; renderSettings(); } }, 'Отмена') : null))),
      h('h3', { class: 'sh' }, `Что я помню (${d.notes.length})`));
    if (!d.notes.length) wrap.append(h('div', { class: 'hint' }, 'Пока пусто. Скажите в чате: «запомни, что мой любимый цвет синий».'));
    for (const n of d.notes) {
      wrap.append(h('div', { class: 'sec-row' }, h('div', {}, h('div', { class: 't' }, n.title), h('div', { class: 'd', style: 'white-space:pre-wrap' }, n.content)),
        h('div', { class: 'actions' },
          h('button', { class: 'btn sm', onclick: () => { memUi.edit = n; renderSettings(); } }, 'Изменить'),
          h('button', { class: 'btn sm danger', onclick: async () => { await api.memoryDelete(n.name); renderSettings(); } }, 'Забыть'))));
    }
    wrap.append(h('div', { class: 'actions', style: 'margin-top:16px' },
      h('button', { class: 'btn', onclick: () => api.memoryOpen() }, 'Открыть папку с памятью'),
      d.notes.length ? h('button', { class: 'btn danger', onclick: async () => { if (confirm('Стереть всю память?')) { await api.memoryClear(); renderSettings(); toast('Память очищена'); } } }, 'Стереть всю память') : null));
  }

  // ---------- вкладка «Расширения»: навыки и MCP ----------
  const extUi = { mcp: null, skills: null, form: null, creating: false, importing: false, error: '' };
  async function renderExtensions(body, only) { await renderExtensionsFull(body); if (only) filterSections(body.querySelector('.secbody'), only); }
  async function renderExtensionsFull(body) {
    const wrap = h('div', { class: 'secbody' }); body.append(wrap);
    const [sk, mc] = await Promise.all([api.skillsList(), api.mcpState()]);
    extUi.skills = sk; extUi.mcp = mc;

    wrap.append(
      h('h3', { class: 'sh' }, 'Навыки (Skills)'),
      sRow('Навыки включены', 'Навык — папка с файлом SKILL.md (формат, общий с Claude и Codex). Модель видит только название и описание, а полный текст загружает, когда он нужен.', sSwitch(sk.enabled, async (v) => { await saveSet({ skillsEnabled: v }); renderSettings(); })),
      sRow('Автоматический выбор навыков', 'Сразу работает только поиск: агент сам находит нужный навык и загружает только его. Экономит токены. Если выключить, названия и описания включённых навыков отправляются модели с запросом.', sSwitch(sk.auto !== false, async (v) => { await saveSet({ skillsAuto: v }); renderSettings(); })));
    wrap.append(h('div', { class: 'hint' }, 'Как это работает: Jarvis сам подбирает навык под задачу. Если навыков много, в запрос идут только 5 самых подходящих к вашему сообщению, остальные он ищет по запросу. Полный текст навыка загружается только когда он нужен. Рядом с навыком видно, сколько раз он использован.'));
    const skUi = (extUi.skUi ||= { q: '', state: 'all', sort: 'name', limit: 40 });
    const count = h('div', { class: 'skills-count' }), listBox = h('div', { class: 'skills-list' });
    const visible = () => sk.items.filter((x) => (skUi.state === 'all' || (skUi.state === 'on') === !!x.enabled) && (!skUi.q || `${x.name} ${x.description || ''}`.toLowerCase().includes(skUi.q)))
      .sort((a, b2) => (skUi.sort === 'on' ? Number(!!b2.enabled) - Number(!!a.enabled) : 0) || a.name.localeCompare(b2.name, 'ru'));
    const draw = () => {
      const items = visible(); listBox.innerHTML = '';
      count.textContent = sk.items.length ? `Показано ${Math.min(items.length, skUi.limit)} из ${items.length}` + (items.length !== sk.items.length ? ` · всего ${sk.items.length}` : '') : '';
      if (!sk.items.length) listBox.append(h('div', { class: 'hint' }, 'Навыков пока нет. Добавьте ссылку из GitHub, ZIP, папку или создайте свой.'));
      else if (!items.length) listBox.append(h('div', { class: 'hint' }, 'Ничего не найдено. Измените поиск или фильтр.'));
      for (const s of items.slice(0, skUi.limit)) listBox.append(h('div', { class: 'sec-row' }, h('div', {}, h('div', { class: 't' }, s.name), h('div', { class: 'd' }, (s.description || '—') + (s.uses ? ` · использован ${s.uses}×` : ''))),
        h('div', { class: 'actions' }, sSwitch(s.enabled, async (v) => { s.enabled = v; await api.skillsToggle({ id: s.id, enabled: v }); }),
          h('button', { class: 'btn sm danger', onclick: async () => { if (confirm(`Удалить навык «${s.name}»?`)) { await api.skillsRemove(s.id); renderSettings(); } } }, 'Удалить'))));
      if (items.length > skUi.limit) listBox.append(h('button', { class: 'btn', onclick: () => { skUi.limit += 40; draw(); } }, `Показать ещё ${Math.min(40, items.length - skUi.limit)}`));
    };
    const setAll = async (on) => { const items = visible(); if (!items.length) return; if (items.length > 20 && !confirm(`${on ? 'Включить' : 'Выключить'} навыков: ${items.length}?`)) return; await Promise.all(items.map((x) => { x.enabled = on; return api.skillsToggle({ id: x.id, enabled: on }); })); draw(); };
    const sel = (opts, key) => { const e = h('select', { class: 'ctl', onchange: (ev) => { skUi[key] = ev.target.value; skUi.limit = 40; draw(); } }, ...opts.map(([v, t]) => h('option', { value: v }, t))); e.value = skUi[key]; return e; };
    if (sk.items.length > 5) wrap.append(h('div', { class: 'skills-bar' },
      h('input', { class: 'ctl', type: 'search', placeholder: 'Поиск навыка…', value: skUi.q, oninput: (e) => { skUi.q = e.target.value.trim().toLowerCase(); skUi.limit = 40; draw(); } }),
      sel([['all', 'Все'], ['on', 'Включённые'], ['off', 'Выключенные']], 'state'), sel([['name', 'По имени А–Я'], ['on', 'Сначала включённые']], 'sort'),
      h('button', { class: 'btn sm', onclick: () => setAll(true) }, 'Включить показанные'), h('button', { class: 'btn sm', onclick: () => setAll(false) }, 'Выключить показанные')));
    wrap.append(count, listBox); draw();
    if (extUi.creating) {
      const n = h('input', { class: 'ctl wide', placeholder: 'Название, например pdf-helper' }), d = h('input', { class: 'ctl wide', placeholder: 'Когда применять: одно предложение' }), b = h('textarea', { class: 'ctl wide', rows: 4, placeholder: 'Инструкция для модели (Markdown)' });
      wrap.append(h('div', { class: 'sec-row' }, h('div', { style: 'display:flex;flex-direction:column;gap:8px;width:100%' }, n, d, b,
        h('div', { class: 'actions' }, h('button', { class: 'btn primary', onclick: async () => { const r = await api.skillsCreate({ name: n.value, description: d.value, body: b.value }); if (r.error) toast(r.error); else { extUi.creating = false; renderSettings(); } } }, 'Создать'), h('button', { class: 'btn', onclick: () => { extUi.creating = false; renderSettings(); } }, 'Отмена')))));
    }
    wrap.append(h('div', { class: 'actions' },
      h('button', { class: 'btn primary', onclick: () => ghSkillFlow() }, 'Добавить ссылку из GitHub'),
      h('button', { class: 'btn', onclick: async () => { const r = await api.skillsImportZip(); if (r.canceled) return; if (r.added) { toast('Установлено навыков: ' + r.added); renderSettings(); } if (r.error) toast(r.error); } }, 'Импортировать ZIP…'),
      h('button', { class: 'btn', onclick: async () => { const r = await api.skillsImport(); if (r.error) toast(r.error); else if (!r.canceled) { toast('Навык импортирован'); renderSettings(); } } }, 'Импортировать папку…'),
      h('button', { class: 'btn', onclick: () => { extUi.creating = true; renderSettings(); } }, 'Создать навык'),
      h('button', { class: 'btn', onclick: () => api.skillsOpen() }, 'Открыть папку навыков')));

    // ---- Установщик репозиториев GitHub и генератор промпта для агента ----
    const repoUi = (extUi.repo ||= { url: '', goal: '', busy: false, report: null, error: '', prompt: '' });
    const kindLabels = { skill: 'SKILL.md', mcp: 'MCP-сервер', avatar: 'Аватар', ui: 'UI-модуль', package: 'Пакет', python: 'Python', other: 'Репозиторий' };
    wrap.append(h('h3', { class: 'sh' }, 'Установка из GitHub (промпт для агента)'));
    wrap.append(h('div', { class: 'hint' }, 'Вставьте ссылку на любой GitHub-репозиторий (навык, MCP-сервер, аватар, тему или инструмент). Jarvis проверит структуру и лицензию и соберёт готовый промпт — агент сам разберётся, установит и обновит настройки с вашим подтверждением.'));
    const rUrl = h('input', { class: 'ctl wide', placeholder: 'https://github.com/owner/repo или owner/repo', value: repoUi.url, oninput: (e) => { repoUi.url = e.target.value; } });
    const rGoal = h('input', { class: 'ctl wide', placeholder: 'Что нужно сделать? (необязательно, например: добавь аватарки в чат и кружок в Live)', value: repoUi.goal, oninput: (e) => { repoUi.goal = e.target.value; } });
    const runInspect = async (presetUrl) => {
      if (presetUrl) { repoUi.url = presetUrl; rUrl.value = presetUrl; }
      const u = repoUi.url.trim();
      if (!u) return toast('Введите ссылку на GitHub-репозиторий');
      repoUi.busy = true; repoUi.error = ''; renderSettings();
      const res = await api.repoInspect({ url: u, goal: repoUi.goal.trim() });
      repoUi.busy = false;
      if (!res || !res.ok) { repoUi.error = (res && res.error) || 'Не удалось проверить репозиторий'; repoUi.report = null; }
      else { repoUi.report = res; repoUi.prompt = res.prompt || ''; }
      renderSettings();
    };
    const rForm = h('div', { class: 'repo-card' },
      h('div', { class: 'repo-row' }, rUrl, h('button', { class: 'btn primary', disabled: repoUi.busy, onclick: () => runInspect() }, repoUi.busy ? 'Проверяю…' : 'Проверить')),
      rGoal,
      h('div', { class: 'repo-chips' },
        h('span', { class: 'hint', style: 'margin:0' }, 'Примеры:'),
        h('button', { class: 'chip', onclick: () => runInspect('joshkim456/visi') }, 'joshkim456/visi'),
        h('button', { class: 'chip', onclick: () => runInspect('modelcontextprotocol/servers') }, 'MCP servers')));
    wrap.append(rForm);
    if (repoUi.error) wrap.append(h('div', { class: 'hint bad' }, repoUi.error));
    if (repoUi.report) {
      const rp = repoUi.report, an = rp.analysis || {};
      const pArea = h('textarea', { class: 'ctl wide repo-prompt', rows: 9, value: repoUi.prompt, oninput: (e) => { repoUi.prompt = e.target.value; } });
      pArea.value = repoUi.prompt;
      const sendToAgent = async () => {
        const text = (repoUi.prompt || '').trim();
        if (!text) return;
        await api.repoSaveExt({ fullName: rp.fullName, url: rp.url, kind: an.primaryKind || 'other', description: rp.description || '', license: an.license || '' });
        if (SW) { await copyDone(text, 'Промпт скопирован — вставьте его в чат агента'); return; }
        $('settings').hidden = true;
        if (typeof setView === 'function') setView('chats');
        if (S.chat && S.chat.history && S.chat.history.length) await newChat();
        $('input').value = text; autoGrow(); $('input').focus();
        toast('Промпт вставлен в чат — нажмите Enter, чтобы запустить агента');
      };
      wrap.append(h('div', { class: 'repo-result' },
        h('div', { class: 'repo-head' },
          h('div', {},
            h('div', { class: 't' }, rp.fullName, ' ',
              ...(an.kinds || []).map((k) => h('span', { class: 'chipst st-run' }, kindLabels[k] || k))),
            h('div', { class: 'd' }, (rp.description || 'Без описания') + (rp.stars ? ` · ★ ${rp.stars}` : '') + (rp.language ? ` · ${rp.language}` : ''))),
          h('span', { class: 'chipst ' + (an.permissive ? 'st-good' : 'st-warn') }, an.license || 'лицензия ?')),
        ...(an.hints || []).map((ht) => h('div', { class: 'hint' }, '• ' + ht)),
        h('div', { class: 'd', style: 'margin:8px 0 4px;font-weight:600' }, 'Готовый промпт для вашего агента (можно отредактировать):'),
        pArea,
        h('div', { class: 'actions' },
          h('button', { class: 'btn primary', onclick: sendToAgent }, 'Отправить агенту в чат'),
          h('button', { class: 'btn', onclick: () => copyDone(repoUi.prompt, 'Промпт скопирован') }, 'Копировать промпт'),
          an.skills && an.skills.length ? h('button', { class: 'btn', onclick: async () => {
            toast('Устанавливаю навыки…');
            const f = await api.skillsGhFind(rp.url);
            if (!f.ok) return toast(f.error);
            const r2 = await api.skillsGhInstall(f.items.map((x) => x.i));
            await api.repoSaveExt({ fullName: rp.fullName, url: rp.url, kind: 'skill', description: rp.description || '', license: an.license || '' });
            toast(`Установлено навыков: ${r2.added}`); renderSettings();
          } }, `Установить навыки (${an.skills.length})`) : null,
          h('button', { class: 'btn', onclick: async () => {
            S.settings.extensions = await api.repoSaveExt({ fullName: rp.fullName, url: rp.url, kind: an.primaryKind || 'other', description: rp.description || '', license: an.license || '' });
            toast('Сохранено в список расширений'); renderSettings();
          } }, 'Сохранить'),
          h('button', { class: 'btn', onclick: () => api.openExternal(rp.url) }, 'Открыть GitHub'))));
    }
    const savedExts = Array.isArray(S.settings.extensions) ? S.settings.extensions : [];
    if (savedExts.length) {
      wrap.append(h('div', { class: 'd', style: 'margin:10px 0 4px;font-weight:600' }, 'Сохранённые репозитории'));
      for (const ex of savedExts) {
        wrap.append(h('div', { class: 'sec-row' },
          h('div', {}, h('div', { class: 't' }, ex.fullName, ' ', h('span', { class: 'chipst st-none' }, kindLabels[ex.kind] || ex.kind || 'репо')),
            h('div', { class: 'd' }, (ex.description || ex.url) + (ex.license ? ` · ${ex.license}` : ''))),
          h('div', { class: 'actions' },
            h('button', { class: 'btn sm', onclick: () => runInspect(ex.url) }, 'Промпт'),
            h('button', { class: 'btn sm', onclick: () => api.openExternal(ex.url) }, 'GitHub'),
            h('button', { class: 'btn sm danger', onclick: async () => { S.settings.extensions = await api.repoRemoveExt(ex.url); renderSettings(); } }, 'Убрать'))));
      }
    }

    wrap.append(h('h3', { class: 'sh' }, 'Серверы MCP (внешние инструменты)'),
      h('div', { class: 'hint wait' }, 'MCP-сервер — это программа, которая запускается на вашем ПК с вашими правами. Подключайте только те, которым доверяете. Пока сервер не «доверенный», каждый его вызов требует вашего подтверждения.'));
    for (const s of mc.servers) {
      const st = mc.status.find((x) => x.id === s.id);
      const chip = st ? h('span', { class: 'chipst ' + ({ ready: 'st-good', starting: 'st-run', error: 'st-bad' }[st.state] || 'st-none'), title: st.error || '' }, { ready: `работает · инструментов: ${st.tools}`, starting: 'запуск…', error: 'ошибка', off: 'выключен' }[st.state] || st.state) : h('span', { class: 'chipst st-none' }, 'выключен');
      wrap.append(h('div', { class: 'sec-row' }, h('div', {}, h('div', { class: 't' }, s.name, ' ', chip), h('div', { class: 'd' }, s.url || `${s.command} ${(s.args || []).join(' ')}`), st && st.error ? h('div', { class: 'd', style: 'color:var(--red)' }, st.error) : null),
        h('div', { class: 'actions' },
          h('label', { class: 'chk', title: 'Включить / выключить' }, sSwitch(s.enabled !== false, async (v) => { extUi.mcp = await api.mcpToggle({ id: s.id, enabled: v }); renderSettings(); })),
          h('label', { class: 'chk', title: 'Выполнять вызовы без подтверждения' }, h('input', { type: 'checkbox', checked: !!s.trusted, onchange: async (e) => { await api.mcpSave({ ...s, args: s.args, trusted: e.target.checked }); } }), 'доверять'),
          h('button', { class: 'btn sm', onclick: () => { extUi.form = { ...s, args: (s.args || []).join(' '), envText: (s.env || []).map((k) => k + '=…').join('\n') }; renderSettings(); } }, 'Изменить'),
          h('button', { class: 'btn sm', onclick: async () => { await api.mcpRestart(s.id); } }, 'Перезапустить'),
          h('button', { class: 'btn sm danger', onclick: async () => { if (confirm(`Удалить сервер «${s.name}»?`)) { await api.mcpRemove(s.id); renderSettings(); } } }, 'Удалить'))));
    }
    if (extUi.form) {
      const f = extUi.form;
      const name = h('input', { class: 'ctl wide', placeholder: 'Название', value: f.name || '' }), cmd = h('input', { class: 'ctl wide', placeholder: 'Команда, например npx', value: f.command || '' }),
        args = h('input', { class: 'ctl wide', placeholder: 'Аргументы, например -y @playwright/mcp@latest', value: f.args || '' }), env = h('textarea', { class: 'ctl wide', rows: 2, placeholder: 'Переменные окружения: KEY=значение (по строке)' }, f.id ? '' : (f.envText || ''));
      wrap.append(h('div', { class: 'sec-row' }, h('div', { style: 'display:flex;flex-direction:column;gap:8px;width:100%' }, name, cmd, args, env,
        h('div', { class: 'actions' }, h('button', { class: 'btn primary', onclick: async () => {
          const envObj = Object.fromEntries(env.value.split('\n').map((l) => l.trim()).filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]));
          extUi.mcp = await api.mcpSave({ id: f.id, name: name.value, command: cmd.value, args: args.value, ...(Object.keys(envObj).length ? { env: envObj } : {}), trusted: !!f.trusted, enabled: true }); extUi.form = null; renderSettings(); } }, f.id ? 'Сохранить и перезапустить' : 'Добавить и запустить'),
        h('button', { class: 'btn', onclick: () => { extUi.form = null; renderSettings(); } }, 'Отмена')))));
    }
    wrap.append(h('div', { class: 'actions' },
      h('button', { class: 'btn', onclick: () => { extUi.form = { name: '', command: '', args: '' }; renderSettings(); } }, 'Добавить сервер'),
      h('button', { class: 'btn', onclick: () => { extUi.importing = !extUi.importing; renderSettings(); } }, 'Импорт конфигурации (JSON)')));
    if (extUi.importing) {
      const t = h('textarea', { class: 'ctl wide', rows: 5, placeholder: '{ "mcpServers": { "имя": { "command": "npx", "args": ["..."] } } } — формат Claude Desktop' });
      wrap.append(h('div', { class: 'sec-row' }, h('div', { style: 'display:flex;flex-direction:column;gap:8px;width:100%' }, t, h('div', { class: 'actions' }, h('button', { class: 'btn primary', onclick: async () => { const r = await api.mcpImport(t.value); if (r.error) toast(r.error); else { extUi.importing = false; toast('Добавлено выключенным: проверьте и включите'); renderSettings(); } } }, 'Импортировать')))));
    }
    wrap.append(h('h3', { class: 'sh' }, 'Проверенные примеры'));
    for (const c of mc.catalog) wrap.append(h('div', { class: 'sec-row' }, h('div', {}, h('div', { class: 't' }, c.title), h('div', { class: 'd' }, `${c.desc} Нужно: ${c.needs}.`)),
      h('button', { class: 'btn sm', onclick: () => { extUi.form = { name: c.name, command: c.command, args: c.args.join(' ') }; renderSettings(); } }, 'Добавить')));
  }

  // ---------- вкладка «Облако» ----------
  const cloudUi = { msg: '', schema: false, mode: 'merge', status: null };
  async function renderCloud(body) {
    const wrap = h('div', { class: 'secbody' }); body.append(wrap);
    const st = cloudUi.status = await api.cloudStatus();
    const say = (r, okText) => { cloudUi.msg = r.ok ? okText || 'Готово' : r.error; cloudUi.ok = r.ok; renderSettings(); };
    const url = h('input', { class: 'ctl wide', placeholder: 'https://xxxx.supabase.co', value: st.url || '' }), key = h('input', { class: 'ctl wide', type: 'password', placeholder: 'Ключ anon (публичный) из Project Settings → API' });
    wrap.append(
      h('div', { class: 'hint' }, 'Синхронизация настроек и ключей между устройствами через ваш проект Supabase. Данные шифруются на этом устройстве кодовой фразой (AES-256) — сервер хранит только шифртекст и прочитать ключи не может. Потеряете кодовую фразу — данные не восстановить.'),
      h('h3', { class: 'sh' }, '1. Проект Supabase'),
      sRow('Адрес и ключ anon', 'Создайте проект на supabase.com, выполните SQL ниже и вставьте адрес с ключом.', h('div', { style: 'display:flex;flex-direction:column;gap:8px' }, url, key,
        h('button', { class: 'btn', onclick: async () => say(await api.cloudConfig({ url: url.value, anonKey: key.value || (st.configured ? '' : '') }), 'Сохранено') }, 'Сохранить'))));
    if (cloudUi.msg) wrap.append(h('div', { class: 'hint ' + (cloudUi.ok ? 'ok' : 'bad') }, cloudUi.msg));
    wrap.append(h('div', { class: 'actions' }, h('button', { class: 'btn sm', onclick: async () => { cloudUi.schema = !cloudUi.schema; renderSettings(); } }, cloudUi.schema ? 'Скрыть SQL' : 'Показать SQL для Supabase')));
    if (cloudUi.schema) { const sql = await api.cloudSchema(); wrap.append(h('pre', { class: 'sqlbox' }, sql), h('button', { class: 'btn sm', onclick: () => { copyDone(sql, 'SQL скопирован'); } }, 'Копировать SQL')); }
    wrap.append(h('h3', { class: 'sh' }, '2. Аккаунт'));
    if (st.signedIn) wrap.append(sRow(`Вы вошли: ${st.email || ''}`, null, h('button', { class: 'btn', onclick: async () => say(await api.cloudSignOut(), 'Вы вышли') }, 'Выйти')));
    else {
      const em = h('input', { class: 'ctl wide', placeholder: 'email', value: cloudUi.email || '', oninput: (e) => { cloudUi.email = e.target.value; } }), pw = h('input', { class: 'ctl wide', type: 'password', placeholder: 'пароль аккаунта (не кодовая фраза)' });
      wrap.append(sRow('Вход или регистрация', st.configured ? null : 'Сначала сохраните адрес и ключ проекта.', h('div', { style: 'display:flex;flex-direction:column;gap:8px' }, em, pw,
        h('div', { class: 'actions' }, h('button', { class: 'btn primary', disabled: !st.configured, onclick: async () => say(await api.cloudSignIn({ email: em.value, password: pw.value }), 'Вход выполнен') }, 'Войти'),
          h('button', { class: 'btn', disabled: !st.configured, onclick: async () => { const r = await api.cloudSignUp({ email: em.value, password: pw.value }); say(r, r.needsConfirm ? 'Проверьте почту: нужно подтвердить email, затем войдите' : 'Аккаунт создан') } }, 'Зарегистрироваться')))));
    }
    if (st.signedIn) {
      const pass = h('input', { class: 'ctl wide', type: 'password', placeholder: 'Кодовая фраза шифрования (от 8 символов)' });
      wrap.append(h('h3', { class: 'sh' }, '3. Синхронизация'),
        sRow('Кодовая фраза', 'Одна и та же на всех устройствах. Не хранится и никуда не отправляется.', pass),
        sRow('Отправить в облако', 'Провайдеры, ключи и предпочтения. Права администратора, доступ к файлам и рабочая папка не синхронизируются.', h('button', { class: 'btn primary', onclick: async () => { const r = await api.cloudPush({ passphrase: pass.value }); say(r, `Отправлено провайдеров: ${r.providers}`); } }, 'Отправить')),
        sRow('Загрузить из облака', 'Режим «слить» добавляет и обновляет, «заменить» — делает как в облаке.', h('div', { class: 'actions' }, sSeg([['merge', 'Слить'], ['replace', 'Заменить']], cloudUi.mode, (v) => { cloudUi.mode = v; renderSettings(); }),
          h('button', { class: 'btn', onclick: async () => { const r = await api.cloudPull({ passphrase: pass.value, mode: cloudUi.mode }); if (r.ok) { await refreshSettings(); renderChrome(); } say(r, `Загружено: добавлено ${r.added}, обновлено ${r.updated}`); } }, 'Загрузить'))));
    }
  }

  // ---------- вкладка «Диагностика» ----------
  const diagUi = { items: null, report: '', busy: false, errors: [] };
  // ---------- мониторинг: расход и остатки по провайдерам ----------
  const monUi = {};
  async function renderMonitor(body) {
    const wrap = h('div', { class: 'secbody' }); body.append(wrap);
    const m = monUi.data = await api.monitorGet(), f = (n) => (n < 1000 ? String(n) : (n / 1000).toFixed(n < 1e4 ? 1 : 0) + 'k');
    wrap.append(h('div', { class: 'hint' }, 'Расход считается по длине текста (≈), поэтому у провайдера цифры могут отличаться. Остаток показывается только там, где провайдер его сообщает: баланс OpenRouter и DeepSeek, лимиты в ответах серверов.'),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', onclick: async (e) => { e.target.disabled = true; e.target.textContent = 'Запрашиваю…'; monUi.data = await api.monitorRefresh(); renderSettings(); } }, 'Обновить остатки')));
    wrap.append(h('div', { class: 'mon-cards' },
      ...[['Сегодня', `≈ ${f(m.totals.todayTok)}`, `${m.totals.todayReq} запр.`], ['За 7 дней', `≈ ${f(m.totals.weekTok)}`, `${m.totals.weekReq} запр.`], ['Провайдеров в работе', String(m.providers.filter((p) => p.wReq).length), 'за неделю']]
        .map(([t, v, s]) => h('div', { class: 'mon-card' }, h('div', { class: 'mc-t' }, t), h('div', { class: 'mc-v' }, v), h('div', { class: 'mc-s' }, s)))));
    const max = Math.max(1, ...m.days.map((d) => d.in + d.out));
    wrap.append(h('h3', { class: 'sh' }, 'Токены по дням'), h('div', { class: 'bars' }, ...m.days.map((d) => h('div', { class: 'bar-col', title: `${d.date}\nотправлено ${d.in}, получено ${d.out}, запросов ${d.req}` },
      h('div', { class: 'bar-v' }, d.in + d.out ? f(d.in + d.out) : ''), h('div', { class: 'bar', style: `height:${Math.max(2, Math.round(((d.in + d.out) / max) * 100))}px` }), h('div', { class: 'bar-l' }, d.date.slice(5))))));
    if (m.cooling && m.cooling.length) {
      wrap.append(h('h3', { class: 'sh' }, 'Временно отложены авто-режимом'));
      for (const c of m.cooling) wrap.append(h('div', { class: 'sec-row' }, h('div', {}, h('div', { class: 't' }, c.name + (c.model ? ' · ' + c.model : ' (весь провайдер)')), h('div', { class: 'd', title: c.detail || '' }, `${c.reason} · до ${new Date(c.until).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`))));
      wrap.append(h('div', { class: 'actions' }, h('button', { class: 'btn sm', onclick: async () => { await api.healthReset(); renderSettings(); } }, 'Сбросить паузы')));
    }
    wrap.append(h('h3', { class: 'sh' }, 'Провайдеры: расход и остаток'));
    if (!m.providers.length) wrap.append(h('div', { class: 'hint' }, 'Пока нет данных: отправьте несколько сообщений.'));
    for (const p of m.providers) {
      const rem = p.balance || p.rate || (p.builtin ? 'бесплатный пул: остаток не сообщается' : 'провайдер не сообщает остаток');
      const pct = p.balancePct ?? p.ratePct;
      wrap.append(h('div', { class: 'sec-row mon-prov' }, h('div', {},
        h('div', { class: 't' }, p.name, p.builtin ? h('span', { class: 'free', style: 'margin-left:8px' }, 'без ключа') : null),
        h('div', { class: 'd' }, `Сегодня: ${p.req} запр., ≈ ${f(p.in + p.out)} ток. · 7 дней: ${p.wReq} запр., ≈ ${f(p.wTok)} ток.${p.limited ? ` · лимит (429): ${p.limited}×` : ''}`),
        p.models.length ? h('div', { class: 'd' }, 'Модели: ' + p.models.map((x) => `${x.model} (${f(x.tok)})`).join(', ')) : null),
        h('div', { class: 'mon-rem' }, h('div', { class: 'd' }, rem), pct !== null && pct !== undefined ? h('div', { class: 'meter' }, h('div', { style: `width:${Math.max(0, Math.min(100, pct))}%` })) : null)));
    }
    if (m.chats.length) { wrap.append(h('h3', { class: 'sh' }, 'Куда ушло: чаты за 7 дней')); const cm = Math.max(1, m.chats[0].tok);
      for (const c of m.chats) wrap.append(h('div', { class: 'sec-row' }, h('div', { style: 'flex:1;min-width:0' }, h('div', { class: 't', style: 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis' }, c.title), h('div', { class: 'meter' }, h('div', { style: `width:${Math.round((c.tok / cm) * 100)}%` }))), h('div', { class: 'd', style: 'margin-left:14px' }, '≈ ' + f(c.tok)))); }
    const fr = m.free;
    wrap.append(h('h3', { class: 'sh' }, 'Бесплатный пул Jarvis (без ключей)'), h('div', { class: 'sec-row' }, h('div', {}, h('div', { class: 't' }, fr.checked ? `Работает моделей: ${fr.working} из ${fr.models}, с инструментами ПК: ${fr.tools}` : `Моделей в пуле: ${fr.models || '—'} (проверка ещё не запускалась)`),
      h('div', { class: 'd' }, 'Подходит для вопросов, текста, кода и простых действий на ПК. Лимиты бесплатных сервисов не фиксированы и не сообщаются: при перегрузке Jarvis сам переходит на другую модель. Для длинных задач подключите свой провайдер.' + (fr.limitedHosts.length ? ' Лимиты за сеанс: ' + fr.limitedHosts.map((x) => `${x.host} ×${x.limited}`).join(', ') + '.' : '')))));
  }

  // ---------- локальная модель ----------
  const locUi = { prog: null, busy: false, msg: null, onlyOk: false };
  const fmtMB = (n) => (n >= 1e9 ? (n / 1e9).toFixed(1) + ' ГБ' : Math.round(n / 1e6) + ' МБ');
  function updateLocalProg() {
    const box = $('locProg'); if (!box) return; const p = locUi.prog; box.hidden = !p; if (!p) return;
    box.querySelector('.lp-t').textContent = p.text + (p.total ? ` · ${fmtMB(p.done)} из ${fmtMB(p.total)}` : '');
    const bar = box.querySelector('.meter > div'); bar.style.width = p.total ? Math.min(100, Math.round(p.done / p.total * 100)) + '%' : (p.stage === 'done' ? '100%' : '30%');
    box.classList.toggle('bad', p.stage === 'error');
  }
  async function renderLocal(body) {
    const wrap = h('div', { class: 'secbody' }); body.append(wrap);
    const st = await api.localState(), cfg = st.cfg || {}, run = async (fn) => { locUi.busy = true; locUi.msg = null; renderSettings(); const r = await fn(); locUi.busy = false; if (r && r.ok === false && !r.canceled) locUi.msg = { kind: 'bad', text: r.error }; locUi.prog = (r && r.ok) ? { text: 'Готово', stage: 'done' } : locUi.prog; renderSettings(); };
    wrap.append(h('div', { class: 'hint' }, 'Маленькая модель работает прямо на вашем ПК, без интернета и ключей. Авто-режим использует её для самых простых вопросов, а при обычной работе агент пользуется онлайн-моделями. На слабом процессоре она отвечает медленно (несколько слов в секунду), зато бесплатно и приватно. Нужно 0,5–2 ГБ свободной памяти.'),
      h('div', { class: 'hint' }, `Ваш процессор: ${st.cpu.avx2 ? 'AVX2' : st.cpu.avx ? 'AVX' : 'без AVX (старый)'} — ${st.cpu.avx || st.cpu.avx2 ? 'подойдёт обычная сборка движка' : 'будет скачана специальная сборка для старых процессоров'}.`),
      h('div', { class: 'sec-row' }, h('div', {}, h('div', { class: 't' }, 'Использовать локальную модель'), h('div', { class: 'd' }, !st.engine ? 'Движок ещё не установлен.' : !st.models.length ? 'Нет ни одной модели.' : cfg.enabled ? `Включена: ${cfg.model.replace(/\.gguf$/i, '')}. Запускается при первом вопросе и выключается через 10 минут простоя.` : 'Выключена.')),
        sSwitch(!!cfg.enabled, async (v) => { if (v && (!st.engine || !st.models.length)) { toast('Сначала нажмите «Включить маленькую модель»'); renderSettings(); return; } await api.localSetEnabled(v); renderSettings(); })));
    wrap.append(h('div', { class: 'locprog', id: 'locProg', hidden: true }, h('div', { class: 'lp-t d' }), h('div', { class: 'meter' }, h('div', { style: 'width:0' })), locUi.busy ? h('button', { class: 'btn sm', onclick: () => api.localCancel() }, 'Отмена') : null));
    if (locUi.msg) wrap.append(h('div', { class: 'hint bad' }, locUi.msg.text));
    wrap.append(h('div', { class: 'actions', style: 'margin:12px 0' },
      h('button', { class: 'btn primary', disabled: locUi.busy, onclick: () => run(() => api.localEnableMini()) }, st.engine && st.models.length ? 'Включить и проверить модель' : 'Включить маленькую модель (скачать и установить)'),
      h('button', { class: 'btn', disabled: locUi.busy, onclick: () => run(() => api.localAddFile()) }, 'Добавить файл модели (.gguf)…'),
      st.engine && st.models.length ? h('button', { class: 'btn', disabled: locUi.busy, onclick: async (e) => { e.target.disabled = true; e.target.textContent = 'Проверяю…'; const r = await api.localTest(); locUi.msg = r.ok ? { kind: 'ok', text: `Ответ модели: «${r.text}» (${(r.ms / 1000).toFixed(1)} с)` } : { kind: 'bad', text: r.error }; renderSettings(); } }, 'Проверить ответ') : null));
    if (locUi.msg && locUi.msg.kind === 'ok') wrap.append(h('div', { class: 'hint ok' }, locUi.msg.text));
    if (st.models.length) { wrap.append(h('h3', { class: 'sh' }, 'Установленные модели'));
      for (const m of st.models) wrap.append(h('div', { class: 'sec-row' }, h('div', {}, h('div', { class: 't' }, m.name, cfg.model === m.file ? h('span', { class: 'free', style: 'margin-left:8px' }, 'выбрана') : null), h('div', { class: 'd' }, fmtMB(m.size))),
        h('div', { class: 'actions' }, cfg.model === m.file ? null : h('button', { class: 'btn sm', onclick: async () => { await api.localSelect(m.file); renderSettings(); } }, 'Выбрать'),
          h('button', { class: 'btn sm danger', onclick: async () => { if (confirm('Удалить файл модели с диска?')) { await api.localRemove(m.file); renderSettings(); } } }, 'Удалить')))); }
    const pc = st.pc;
    wrap.append(h('h3', { class: 'sh' }, 'Проверка вашего ПК'),
      h('div', { class: 'pc-grid' },
        ...[['Память', `${pc.ramTotalGB.toFixed(1)} ГБ, свободно ${pc.ramFreeGB.toFixed(1)} ГБ`], ['Процессор', `${pc.cpuName || '—'} · ${pc.cores} ядер`], ['Видеокарта', (pc.gpu.name || '—') + ' (локальная модель считает на процессоре)'], ['Диск', pc.diskFreeGB ? `свободно ${pc.diskFreeGB.toFixed(0)} ГБ` : '—']]
          .map(([t, v]) => h('div', { class: 'pc-item' }, h('div', { class: 'd' }, t), h('div', { class: 't' }, v)))));
    const only = h('input', { type: 'checkbox', checked: locUi.onlyOk, onchange: (e) => { locUi.onlyOk = e.target.checked; renderSettings(); } });
    wrap.append(h('h3', { class: 'sh' }, 'Модели: что потянет ваш ПК'), h('label', { class: 'hint', style: 'display:flex;gap:8px;align-items:center' }, only, 'Показывать только подходящие'));
    const BADGE = { good: ['✓ подходит', 'ok'], slow: ['⚠ потянет с оговорками', 'warn'], no: ['✕ не подходит', 'bad'] };
    for (const c of st.catalog.filter((x) => !locUi.onlyOk || x.fit.level !== 'no')) {
      const [bt, bk] = BADGE[c.fit.level];
      wrap.append(h('div', { class: 'sec-row mrec' + (st.recommended === c.id ? ' rec' : '') }, h('div', {},
        h('div', { class: 't' }, c.name, st.recommended === c.id ? h('span', { class: 'free', style: 'margin-left:8px' }, 'рекомендуем') : null, h('span', { class: 'badge-' + bk, style: 'margin-left:8px' }, bt)),
        h('div', { class: 'd' }, `${fmtMB(c.size)} · нужно ≈${c.fit.needGB} ГБ памяти · скорость ≈${c.fit.tps} слов/с (${c.fit.speed}) · ${c.note}`), c.fit.reason ? h('div', { class: 'd' }, c.fit.reason) : null),
        c.have ? h('span', { class: 'free' }, 'скачана') : h('button', { class: 'btn sm' + (c.fit.level === 'good' ? ' primary' : ''), disabled: locUi.busy || c.fit.level === 'no', onclick: () => run(async () => { if (!st.engine) { const e = await api.localInstallEngine(); if (!e.ok) return e; } return api.localDownload(c.id); }) }, 'Скачать')));
    }
    const url = h('input', { class: 'ctl', placeholder: 'Прямая ссылка на файл .gguf (например, со страницы модели на Hugging Face)', style: 'flex:1' });
    wrap.append(h('div', { class: 'actions', style: 'margin:10px 0' }, url, h('button', { class: 'btn', disabled: locUi.busy, onclick: () => url.value.trim() && run(async () => { if (!st.engine) { const e = await api.localInstallEngine(); if (!e.ok) return e; } return api.localDownloadUrl(url.value.trim()); }) }, 'Скачать по ссылке')));
    wrap.append(h('div', { class: 'hint' }, 'Движок: llama.cpp (github.com/ggml-org/llama.cpp), модели: Hugging Face. Свой файл .gguf можно взять откуда угодно: просто нажмите «Добавить файл модели».'));
    updateLocalProg();
  }

  // ---------- Telegram ----------
  const tgUi = { found: null, msg: '' };
  function renderTelegram(body) {
    const wrap = h('div', { class: 'secbody' }); body.append(wrap);
    const t = S.settings.telegram || { chats: [] }, save = async (patch) => { S.settings = (await api.setSettings({ telegram: patch })).settings; renderSettings(); };
    const tok = h('input', { class: 'ctl', type: 'password', placeholder: t.token ? '•••  (токен сохранён)' : '123456:ABC… — токен от @BotFather', autocomplete: 'off', spellcheck: 'false' });
    const say = (kind, text) => { tgUi.msg = { kind, text }; renderSettings(); };
    wrap.append(h('div', { class: 'hint' }, 'Агент сможет писать в Telegram от имени вашего бота и читать входящие сообщения, но только в чатах из списка ниже. Создайте бота у @BotFather, вставьте токен, напишите боту любое сообщение (или добавьте его в канал или группу администратором), затем нажмите «Найти чаты».'),
      h('h3', { class: 'sh' }, 'Бот'),
      h('div', { class: 'sec-row' }, h('div', {}, h('div', { class: 't' }, 'Токен бота'), h('div', { class: 'd' }, 'Хранится зашифрованным и не показывается агенту.')),
        h('div', { class: 'actions' }, tok, h('button', { class: 'btn primary', onclick: async () => { if (!tok.value.trim()) return toast('Вставьте токен'); await save({ token: tok.value.trim() }); const r = await api.tgTest(); tgUi.msg = r.ok ? { kind: 'ok', text: `Бот найден: ${r.bot} (${r.name})` } : { kind: 'bad', text: r.error }; renderSettings(); } }, 'Сохранить и проверить'))),
      h('div', { class: 'sec-row' }, h('div', {}, h('div', { class: 't' }, 'Включить бота'), h('div', { class: 'd' }, 'Jarvis раз в несколько секунд читает новые сообщения, чтобы агент мог их видеть и находить ваши чаты.')), sSwitch(!!t.enabled, (v) => save({ enabled: v }))),
      h('div', { class: 'sec-row' }, h('div', {}, h('div', { class: 't' }, 'Выполнять задания из Telegram'), h('div', { class: 'd' }, 'Сообщение из разрешённого чата запускает агента, и результат он присылает обратно. Осторожно: так можно управлять этим ПК из Telegram. Опасные действия всё равно ждут вашего разрешения на ПК, если не включён режим «без вопросов».')), sSwitch(!!t.autoReply, (v) => save({ autoReply: v }))));
    if (tgUi.msg) wrap.append(h('div', { class: 'hint ' + tgUi.msg.kind }, tgUi.msg.text));
    wrap.append(h('h3', { class: 'sh' }, 'Разрешённые чаты'));
    if (!(t.chats || []).length) wrap.append(h('div', { class: 'hint' }, 'Пока нет чатов. Нажмите «Найти чаты» или добавьте вручную по id или @имени канала.'));
    for (const c of t.chats || []) wrap.append(h('div', { class: 'sec-row' }, h('div', {}, h('div', { class: 't' }, c.title), h('div', { class: 'd' }, `${c.type || 'чат'} · ${c.id}`)),
      h('div', { class: 'actions' }, h('button', { class: 'btn sm', onclick: async () => { const r = await api.tgSendTest(c.id); tgUi.msg = r.ok ? { kind: 'ok', text: 'Тестовое сообщение отправлено в «' + c.title + '»' } : { kind: 'bad', text: r.error }; renderSettings(); } }, 'Тест'),
        h('button', { class: 'btn sm danger', onclick: () => save({ chats: t.chats.filter((x) => x.id !== c.id) }) }, 'Убрать'))));
    const manual = h('input', { class: 'ctl', placeholder: '@имя_канала или id чата', style: 'width:220px' });
    wrap.append(h('div', { class: 'actions', style: 'margin:10px 0' }, h('button', { class: 'btn primary', onclick: async (e) => { e.target.disabled = true; const r = await api.tgDiscover(); e.target.disabled = false; if (!r.ok) { tgUi.msg = { kind: 'bad', text: r.error }; tgUi.found = null; } else { tgUi.found = r.chats; tgUi.msg = r.chats.length ? { kind: 'ok', text: `Найдено чатов: ${r.chats.length}. Нажмите «Разрешить» у нужных.` } : { kind: 'bad', text: 'Чатов пока нет: напишите боту сообщение (или добавьте в канал) и нажмите ещё раз.' }; } renderSettings(); } }, 'Найти чаты'),
      manual, h('button', { class: 'btn', onclick: () => { const v = manual.value.trim(); if (v) save({ chats: [...(t.chats || []), { id: v, title: v, type: 'вручную', username: v.startsWith('@') ? v : undefined }] }); } }, 'Добавить вручную')));
    for (const c of tgUi.found || []) if (!(t.chats || []).some((x) => String(x.id) === String(c.id))) wrap.append(h('div', { class: 'sec-row' }, h('div', {}, h('div', { class: 't' }, c.title), h('div', { class: 'd' }, `${c.type} · ${c.id}`)), h('button', { class: 'btn sm primary', onclick: () => save({ chats: [...(t.chats || []), { id: c.id, title: c.title, type: c.type }] }) }, 'Разрешить')));
  }

  async function renderDiag(body) {
    const wrap = h('div', { class: 'secbody' }); body.append(wrap);
    wrap.append(h('div', { class: 'hint' }, 'Проверяет окружение, права, связь с провайдерами, голосовой ввод и недавние ошибки и подсказывает, что исправить.'),
      h('div', { class: 'actions' },
        h('button', { class: 'btn primary', disabled: diagUi.busy, onclick: async () => {
          diagUi.busy = true; renderSettings();
          const r = await api.diagRun(); diagUi.items = r.items; diagUi.report = r.report;
          try { const devs = await navigator.mediaDevices.enumerateDevices(); const n = devs.filter((d) => d.kind === 'audioinput').length; diagUi.items.push(n ? { id: 'mic', title: 'Микрофон', status: 'ok', detail: `устройств записи: ${n}`, hint: '' } : { id: 'mic', title: 'Микрофон', status: 'warn', detail: 'не найден', hint: 'Подключите микрофон и разрешите доступ в Параметры Windows → Конфиденциальность.' }); } catch { /* нет доступа */ }
          diagUi.errors = await api.diagErrors(); diagUi.busy = false; renderSettings(); } }, diagUi.busy ? 'Проверяю…' : 'Запустить проверку'),
        diagUi.items ? h('button', { class: 'btn', onclick: () => copyDone(diagUi.report, 'Отчёт скопирован') }, 'Копировать отчёт') : null,
        h('button', { class: 'btn', onclick: () => api.diagOpenLogs() }, 'Открыть журнал')));
    const ICON = { ok: ['✔', 'var(--green)'], warn: ['⚠', 'var(--amber)'], fail: ['✘', 'var(--red)'], skip: ['–', 'var(--dim)'] };
    for (const i of diagUi.items || []) wrap.append(h('div', { class: 'sec-row' }, h('div', {}, h('div', { class: 't' }, h('span', { style: `color:${ICON[i.status][1]};margin-right:8px` }, ICON[i.status][0]), i.title), h('div', { class: 'd' }, i.detail), i.hint ? h('div', { class: 'd', style: 'color:var(--accent2)' }, '→ ' + i.hint) : null)));
    if (diagUi.errors.length) { wrap.append(h('h3', { class: 'sh' }, 'Последние ошибки')); for (const e of diagUi.errors.slice().reverse().slice(0, 10)) wrap.append(h('div', { class: 'd', style: 'padding:4px 0' }, `${new Date(e.t).toLocaleString()} · ${e.area}: ${e.msg.slice(0, 220)}`)); }
  }

  // ---------- вопрос от агента (окно с вариантами) ----------
  function closeQuestion(callId) { document.querySelectorAll(`.overlay[data-q="${callId}"]`).forEach((e) => e.remove()); }
  function showQuestion({ callId, question, options }) {
    closeQuestion(callId);
    const input = h('input', { placeholder: 'Свой вариант…' });
    const reply = (v) => { api.answer(callId, v); closeQuestion(callId); };
    const ov = h('div', { class: 'overlay', 'data-q': callId },
      h('div', { class: 'dlg' }, h('h3', {}, 'Jarvis спрашивает'), h('p', { class: 'qtext' }, question),
        options && options.length ? h('div', { class: 'qopts' }, ...options.map((o) => h('button', { class: 'btn', onclick: () => reply(o) }, o))) : null,
        h('div', { class: 'qcustom' }, input, h('button', { class: 'btn primary', onclick: () => { if (input.value.trim()) reply(input.value.trim()); } }, 'Ответить')),
        h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => reply('') }, 'Пропустить'))));
    document.body.append(ov);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && input.value.trim()) reply(input.value.trim()); });
    (ov.querySelector('.qopts .btn') || input).focus();
  }

  const TAB_TITLES = { providers: 'Провайдеры и модели', agent: 'Агент', voice: 'Голос и Live', interface: 'Интерфейс', skills: 'Навыки', mcp: 'Инструменты (MCP)', memory: 'Память', security: 'Безопасность', data: 'Данные и бэкап', cloud: 'Облако', monitor: 'Мониторинг', telegram: 'Telegram', local: 'Локальная модель', diag: 'Диагностика' };
  const GEN_PARTS = { agent: ['Авто-режим', 'Генерация', 'Агент'], voice: ['Голосовой ввод и Live-режим'], interface: ['Аватар (Visi)', 'Интерфейс'], data: ['Данные'] };
  const EXT_PARTS = { skills: ['Навыки (Skills)', 'Установка из GitHub (промпт для агента)'], mcp: ['Серверы MCP (внешние инструменты)', 'Проверенные примеры'] };
  function filterSections(wrap, titles) {                    // оставляем только нужные разделы по заголовкам
    if (!wrap) return; let keep = false;
    for (const c of [...wrap.children]) { if (c.classList && c.classList.contains('sh')) keep = titles.includes(c.textContent); if (!keep) c.remove(); }
  }
  function applySearch() {                                    // поиск по строкам текущего раздела
    const q = ($('paneSearch').value || '').trim().toLowerCase(), wrap = $('settingsBody').querySelector('.secbody'); if (!wrap) return;
    let head = null, any = false;
    const flush = () => { if (head) head.hidden = !!q && !any; };
    for (const c of wrap.children) {
      if (c.classList.contains('sh')) { flush(); head = c; any = false; continue; }
      if (!c.classList.contains('sec-row')) continue;
      const hit = !q || c.textContent.toLowerCase().includes(q); c.hidden = !hit; if (hit) any = true;
    }
    flush();
  }
  function renderSettings() {
    if (AV.preview) { AV.preview.destroy(); AV.preview = null; }
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === ui.tab));
    $('paneTitle').textContent = TAB_TITLES[ui.tab] || 'Настройки';
    const noSearch = ['providers', 'skills'].includes(ui.tab);   // у провайдеров и навыков свой поиск
    document.querySelector('.spane-head').classList.toggle('nosearch', noSearch);
    const body = $('settingsBody'), prev = body.querySelector('.secbody');
    const keep = prev && ui.lastTab === ui.tab ? prev.scrollTop : 0; ui.lastTab = ui.tab;   // перерисовка не должна подкидывать вверх
    body.innerHTML = '';
    const fn = GEN_PARTS[ui.tab] ? (b) => renderGeneral(b, GEN_PARTS[ui.tab]) : EXT_PARTS[ui.tab] ? (b) => renderExtensions(b, EXT_PARTS[ui.tab])
      : ({ providers: renderProviders, memory: renderMemory, telegram: renderTelegram, local: renderLocal, security: renderSecurity, cloud: renderCloud, monitor: renderMonitor, diag: renderDiag }[ui.tab] || renderSecurity);
    Promise.resolve(fn(body)).then(() => { applySearch(); const sb = body.querySelector('.secbody'); if (sb && keep) sb.scrollTop = keep; });
  }
  async function refreshSettings() { S.settings = (await api.getState()).settings; }
  function selectProvider(sel) { ui.sel = sel; ui.msg = null; ui.draft = {}; ui.filter = ''; api.unwatchClipboard(); ui.watching = null; renderSettings(); }

  function renderProviders(body) {
    const list = h('div', { class: 'plist' });
    const used = S.settings.providers;
    const q = (ui.pq || '').trim().toLowerCase();
    if (used.length) {
      list.append(h('h4', {}, 'ПОДКЛЮЧЕНО'));
      for (const pv of used) {
        list.append(h('button', { class: 'prow' + (ui.sel === pv.id ? ' active' : ''), onclick: () => selectProvider(pv.id) },
          h('span', { class: 'dot' + (pv.connected ? ' ok' : pv.connected === false ? ' bad' : '') }), h('span', { class: 'pn' }, pv.name),
          S.settings.activeProviderId === pv.id ? h('span', { class: 'free' }, 'активный') : null));
      }
    }
    const search = h('input', { class: 'psearch', placeholder: `Найти среди ${S.presets.length} провайдеров`, value: ui.pq || '', spellcheck: 'false' });
    search.addEventListener('input', (e) => { ui.pq = e.target.value; renderAddList(); });
    list.append(h('button', { class: 'btn primary wide', onclick: () => openDetectDialog() }, '＋ Добавить провайдера по ссылке'),
      h('h4', {}, 'ДОБАВИТЬ ПРОВАЙДЕРА ИЛИ ЕЩЁ ОДИН АККАУНТ'), search, h('div', { id: 'addList' }));
    body.append(list, h('div', { class: 'pdetail', id: 'pdetail' }));
    renderAddList();
    renderDetail();
  }
  // Любой сервис: вставьте ссылку и/или ключ, Jarvis сам найдёт адрес API, способ авторизации и модели.
  function openDetectDialog() {
    const url = h('input', { placeholder: 'https://example.com/v1 — адрес API, эндпоинт или сайт сервиса', spellcheck: 'false' });
    const key = h('input', { type: 'password', placeholder: 'API-ключ (если оставить ссылку пустой, сервис определится по ключу)', autocomplete: 'off', spellcheck: 'false' });
    const name = h('input', { placeholder: 'Название (необязательно)' });
    const manual = h('input', { placeholder: 'Модели вручную через запятую (если у сервиса нет списка моделей)' });
    const log = h('div', { class: 'detect-log' }), ov = h('div', { class: 'overlay', onmousedown: (e) => { if (e.target === ov) ov.remove(); } });
    const go = h('button', { class: 'btn primary' }, 'Найти и подключить');
    const say = (kind, text, extra) => { log.innerHTML = ''; log.append(h('div', { class: 'hint ' + kind }, text)); if (extra) log.append(extra); };
    const hostName = (u) => { try { const l = new URL(/^[a-z]+:\/\//i.test(u) ? u : 'https://' + u).hostname.split('.').filter((x) => !['api', 'www', 'docs', 'platform', 'com', 'ai', 'io', 'dev', 'net', 'org', 'cloud'].includes(x)); return (l.pop() || 'Провайдер').replace(/^./, (c) => c.toUpperCase()); } catch { return 'Провайдер'; } };
    async function run() {
      if (!url.value.trim() && !key.value.trim()) return say('bad', 'Вставьте ссылку или ключ.');
      go.disabled = true; say('wait', 'Проверяю адреса и способы авторизации…');
      const r = await api.detectProvider({ url: url.value.trim(), key: key.value.trim() }); go.disabled = false;
      const details = h('details', { class: 'detect-tried' }, h('summary', {}, 'Что проверялось'), ...(r.tried || []).map((t) => h('div', { class: 'd' }, `${t.status || '—'} · ${t.url}${t.note ? ' · ' + t.note : ''}`)));
      const manualIds = manual.value.split(',').map((x) => x.trim()).filter(Boolean);
      if (!r.ok && !(r.reason === 'auth' && manualIds.length)) {
        const force = r.reason === 'auth' || r.reason === 'notfound' || r.reason === 'html' ? h('button', { class: 'btn', style: 'margin-top:8px', onclick: () => save({ base: r.base || url.value.trim(), kind: r.kind || 'openai', authStyle: 'bearer' }, true) }, 'Подключить как есть (OpenAI-совместимый)') : null;
        return say('bad', r.message || 'Не удалось определить провайдера.', h('div', {}, force, details));
      }
      await save(r, false, manualIds);
    }
    async function save(r, force, manualIds = []) {
      const base = r.base || normalizeLocal(url.value);
      const input = { presetId: r.presetId || 'custom', name: name.value.trim() || (r.presetId ? undefined : hostName(url.value || base)), baseUrl: base, kind: r.kind || 'openai', authStyle: r.authStyle || 'bearer', apiKey: key.value.trim(), manualModels: manualIds.length ? manualIds : (r.manualModel ? [] : undefined) };
      if (!input.name) delete input.name;
      say('wait', 'Подключаю…'); const saved = await api.saveProvider(input);
      const p = await api.loadModels(saved.id); await refreshSettings(); ui.sel = saved.id;
      if (!p.connected && !force) { ui.msg = { sel: saved.id, kind: 'bad', text: 'Нет связи: ' + p.error }; ov.remove(); renderSettings(); return; }
      ui.msg = { sel: saved.id, kind: p.connected ? 'ok' : 'bad', text: p.connected ? `Подключено · моделей: ${p.models.length}${p.models.length ? '. Проверьте, какие рабочие.' : '. Список моделей сервис не отдаёт: добавьте модель вручную в карточке провайдера.'}` : 'Нет связи: ' + p.error };
      ov.remove(); renderSettings(); renderChrome();
      if (p.connected && p.models.length && p.models.length <= 12) checkAll(provById(saved.id), p.models.map((m) => m.id));
    }
    const normalizeLocal = (u) => String(u || '').trim().replace(/\/+$/, '');
    go.onclick = run;
    ov.append(h('div', { class: 'dlg wide' }, h('h3', {}, 'Добавить провайдера по ссылке'),
      h('div', { class: 'hint' }, 'Подойдёт любой сервис с OpenAI-совместимым API или Anthropic Messages. Можно вставить адрес API, ссылку на эндпоинт (…/chat/completions) или просто сайт: адрес и способ авторизации Jarvis подберёт сам.'),
      h('div', { class: 'field' }, h('label', {}, 'Ссылка'), url), h('div', { class: 'field' }, h('label', {}, 'API-ключ'), key),
      h('details', { class: 'detect-more' }, h('summary', {}, 'Дополнительно'), h('div', { class: 'field' }, h('label', {}, 'Название'), name), h('div', { class: 'field' }, h('label', {}, 'Модели вручную'), manual)),
      log, h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => ov.remove() }, 'Отмена'), go)));
    document.body.append(ov); url.focus();
    [url, key].forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); }));
  }
  function renderAddList() {
    const box = $('addList'); if (!box) return; box.innerHTML = '';
    const q = (ui.pq || '').trim().toLowerCase();
    const groups = S.groups && S.groups.length ? S.groups : [['all', 'ПРОВАЙДЕРЫ']];
    let shown = 0;
    for (const [gid, title] of groups) {
      const items = S.presets.filter((pr) => (gid === 'all' || pr.group === gid) && (!q || pr.name.toLowerCase().includes(q) || (pr.note || '').toLowerCase().includes(q)));
      if (!items.length) continue;
      box.append(h('div', { class: 'ghead' }, title));
      for (const pr of items) {
        shown++;
        box.append(h('button', { class: 'prow' + (ui.sel === 'new:' + pr.id ? ' active' : ''), onclick: () => selectProvider('new:' + pr.id) },
          h('span', { class: 'plus' }, '＋'), h('span', { class: 'pn' }, pr.name), pr.builtin ? h('span', { class: 'free' }, 'без ключа') : pr.free && pr.group === 'free' ? h('span', { class: 'free' }, 'free') : null));
      }
    }
    if (!shown) box.append(h('div', { class: 'hint', style: 'padding:6px 8px' }, 'Ничего не найдено. Подойдёт «Свой endpoint» — любой OpenAI-совместимый адрес.'));
  }

  function renderDetail() {
    const d = $('pdetail'); if (!d) return; d.innerHTML = '';
    const info = selInfo(); if (!info) return;
    const { prov, preset: pr } = info;
    const custom = pr.id === 'custom';
    const sameCount = S.settings.providers.filter((x) => x.presetId === pr.id).length;
    d.append(h('h2', {}, prov ? prov.name : `Новый аккаунт: ${pr.name}`), h('div', { class: 'sub' }, pr.note || ''));
    if (pr.probe) {   // локальный сервер: запущен ли он и нужен ли ключ
      const probeEl = h('div', { class: 'hint wait', id: 'probe' }, 'Ищу запущенный сервер…'); d.append(probeEl);
      const sel = ui.sel;
      api.probe((prov && prov.baseUrl) || pr.baseUrl).then((r) => {
        if (ui.sel !== sel || !probeEl.isConnected) return;
        probeEl.className = 'hint ' + (r.running ? 'ok' : 'bad');
        probeEl.textContent = r.running ? `✔ Сервер найден: ${(prov && prov.baseUrl) || pr.baseUrl}${r.needsKey ? ' — нужен ключ (создайте его в панели сервера)' : ''}` : `✘ Сервер не отвечает. ${pr.startHint || 'Запустите программу и повторите.'}`;
      });
    }
    d.append(h('div', { class: 'field' }, h('label', {}, 'Название (чтобы различать несколько аккаунтов)'),
      h('input', { id: 'nameInput', value: ui.draft.name ?? (prov ? prov.name : (sameCount ? `${pr.name} ${sameCount + 1}` : pr.name)), oninput: (e) => { ui.draft.name = e.target.value; } })));

    if (pr.oauth === 'openrouter') {
      d.append(h('div', { class: 'actions' },
        h('button', { class: 'btn primary', disabled: ui.login, onclick: loginBrowser }, ui.login ? 'Ждём вход в браузере…' : (prov ? 'Войти заново (другой аккаунт)' : 'Войти через браузер')),
        ui.login ? h('button', { class: 'btn', onclick: () => api.cancelLogin() }, 'Отмена') : null),
        h('div', { class: 'hint' }, 'Откроется браузер: войдите в аккаунт OpenRouter и разрешите доступ — ключ вернётся в приложение сам. Бесплатные модели помечены :free.'),
        h('div', { class: 'sep' }));
    }
    if (custom) {
      d.append(h('div', { class: 'field' }, h('label', {}, 'Base URL (например http://localhost:8000/v1)'), h('input', { id: 'urlInput', value: ui.draft.baseUrl ?? prov?.baseUrl ?? '', oninput: (e) => { ui.draft.baseUrl = e.target.value; } })),
        h('div', { class: 'field' }, h('label', {}, 'Тип API'), (() => {
          const s = h('select', { onchange: (e) => { ui.draft.kind = e.target.value; } }, h('option', { value: 'openai' }, 'OpenAI-совместимый'), h('option', { value: 'anthropic' }, 'Anthropic Messages'));
          s.value = ui.draft.kind ?? prov?.kind ?? 'openai'; return s; })()),
        h('div', { class: 'field' }, h('label', {}, 'Авторизация'), (() => {
          const s = h('select', { onchange: (e) => { ui.draft.authStyle = e.target.value; } }, ...[['bearer', 'Authorization: Bearer (по умолчанию)'], ['x-api-key', 'Заголовок x-api-key'], ['api-key', 'Заголовок api-key'], ['none', 'Без ключа']].map(([v, t]) => h('option', { value: v }, t)));
          s.value = ui.draft.authStyle ?? prov?.authStyle ?? 'bearer'; return s; })()),
        h('div', { class: 'field' }, h('label', {}, 'Модели вручную через запятую (если у сервиса нет списка моделей)'), h('input', { value: ui.draft.manual ?? (prov?.manualModels || []).join(', '), oninput: (e) => { ui.draft.manual = e.target.value; } })));
    }
    if (pr.needsKey) {
      const keyInput = h('input', { id: 'keyInput', type: 'password', placeholder: prov?.hasKey ? `Сохранён ключ ${prov.keyHint} — введите новый, чтобы заменить` : 'Вставьте API-ключ', autocomplete: 'off', spellcheck: 'false' });
      keyInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') connect(); });
      d.append(h('div', { class: 'field' }, h('label', {}, 'API-ключ'),
        h('div', { class: 'keyrow' }, keyInput, h('button', { class: 'btn', onclick: () => { keyInput.type = keyInput.type === 'password' ? 'text' : 'password'; } }, 'Показать'))));
      if (pr.keyUrl) d.append(h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: getKey }, 'Получить ключ на сайте'),
        ui.watching === pr.id ? h('span', { class: 'hint wait' }, 'Скопируйте ключ на сайте — я подставлю его сам…') : null));
    }
    d.append(h('div', { class: 'actions' },
      h('button', { class: 'btn primary', onclick: () => connect() }, prov ? 'Сохранить и обновить модели' : 'Подключиться'),
      prov && S.settings.activeProviderId !== prov.id ? h('button', { class: 'btn', onclick: async () => { S.settings = await api.setActive({ id: prov.id }); renderChrome(); renderSettings(); } }, 'Сделать активным') : null,
      prov ? h('button', { class: 'btn', onclick: () => selectProvider('new:' + pr.id) }, 'Добавить ещё аккаунт') : null,
      prov ? h('button', { class: 'btn danger', onclick: removeProvider }, 'Удалить') : null));
    if (prov) d.append(h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: prov.autoInclude !== false, onchange: async (e) => { await api.saveProvider({ id: prov.id, autoInclude: e.target.checked }); await refreshSettings(); renderChrome(); } }), 'Использовать в авто-режиме'));
    if (sameCount > 1 || (!prov && sameCount)) d.append(h('div', { class: 'hint' }, 'Аккаунты одного провайдера работают как резервные: при лимите или ошибке агент сам переключится на следующий.'));

    if (ui.msg && ui.msg.sel === ui.sel) d.append(h('div', { class: 'hint ' + ui.msg.kind }, ui.msg.text));
    else if (prov && prov.connected) d.append(h('div', { class: 'hint ok' }, `Связь есть · моделей: ${(prov.models || []).length}`));
    else if (prov && prov.connected === false) d.append(h('div', { class: 'hint bad' }, 'Нет связи: ' + (prov.error || 'неизвестная ошибка')));

    if (prov && prov.models && prov.models.length) { d.append(h('div', { class: 'sep' }), h('div', { id: 'models' })); renderModels(); }
  }

  const statusChip = (m, checking) => {
    if (checking) return h('span', { class: 'chipst st-run' }, 'проверяю…');
    const c = m.check;
    if (!c) return h('span', { class: 'chipst st-none' }, m.toolsHint ? 'не проверена · tools?' : 'не проверена');
    if (!c.ok) return h('span', { class: 'chipst st-bad', title: c.error }, 'не работает');
    return c.tools ? h('span', { class: 'chipst st-good', title: `${c.ms} мс` }, 'работает · инструменты') : h('span', { class: 'chipst st-warn', title: 'Отвечает, но не вызывает инструменты — для управления ПК не подойдёт' }, 'работает · без инструментов');
  };

  function renderModels() {
    const box = $('models'); if (!box) return;
    const info = selInfo(); const prov = info && info.prov; if (!prov) return;
    box.innerHTML = '';
    const all = prov.models || [];
    const okCount = all.filter((m) => m.check && m.check.ok).length;
    const badCount = all.filter((m) => m.check && !m.check.ok).length;
    const unchecked = all.filter((m) => !m.check).map((m) => m.id);
    const running = ui.checking && ui.checking.providerId === prov.id;
    const gw = !!(info.preset && info.preset.gateway && all.length > 12);   // у роутера сотни моделей: проверяем только «auto» и комбо
    const pool = gw ? all.slice(0, 12) : all;
    box.append(h('div', { class: 'mhead' }, h('h3', {}, `Модели · ${all.length}` + (okCount || badCount ? ` · рабочих ${okCount}, нет ${badCount}` : '')),
      running ? h('button', { class: 'btn sm', onclick: () => api.cancelChecks() }, `Остановить (${ui.checking.done}/${ui.checking.total})`)
        : h('button', { class: 'btn sm', onclick: () => checkAll(prov, (unchecked.length ? unchecked : all.map((m) => m.id)).filter((id) => !gw || pool.some((m) => m.id === id))) }, gw ? `Проверить первые ${pool.length}` : unchecked.length && unchecked.length < all.length ? `Проверить новые (${unchecked.length})` : `Проверить все (${all.length})`)));
    if (gw) box.append(h('div', { class: 'hint' }, 'У роутера сотни моделей: проверяются «auto» и ваши комбо (они в начале списка). Любую другую модель можно проверить кнопкой справа — это настоящий запрос через роутер.'));
    const f = h('input', { class: 'search', placeholder: 'Фильтр по названию', value: ui.filter, style: 'margin-bottom:10px' });
    f.addEventListener('input', (e) => { ui.filter = e.target.value; renderRows(); });
    box.append(h('div', { class: 'mhead' }, f, h('label', {}, h('input', { type: 'checkbox', checked: ui.onlyOk, onchange: (e) => { ui.onlyOk = e.target.checked; renderRows(); } }), 'только рабочие')));
    box.append(h('div', { class: 'mtable', id: 'mrows' })); renderRows();

    function renderRows() {
      const t = $('mrows'); t.innerHTML = '';
      const q = ui.filter.toLowerCase();
      const rank = (m) => (m.check && m.check.ok ? (m.check.tools ? 0 : 1) : m.check ? 3 : 2);
      const rows = all.filter((m) => (!q || m.id.toLowerCase().includes(q)) && (!ui.onlyOk || (m.check && m.check.ok))).sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id));
      if (!rows.length) t.append(h('div', { class: 'hint', style: 'padding:14px' }, ui.onlyOk ? 'Рабочих моделей пока нет — нажмите «Проверить все».' : 'Ничего не найдено'));
      for (const m of rows.slice(0, 200)) {
        const chk = ui.checking && ui.checking.providerId === prov.id && ui.checking.active.has(m.id);
        const selected = S.settings.activeProviderId === prov.id && prov.model === m.id;
        t.append(h('div', { class: 'mrow' + (selected ? ' sel' : '') },
          h('div', { class: 'mid', title: m.id }, m.id, m.free ? h('small', {}, 'бесплатно') : null),
          statusChip(m, chk),
          h('div', { class: 'mact' },
            h('button', { class: 'btn sm', disabled: chk, onclick: () => checkOne(prov, m.id) }, 'Проверить'),
            h('button', { class: 'btn sm' + (selected ? ' primary' : ''), onclick: async () => { S.settings = await api.setActive({ id: prov.id, model: m.id }); renderChrome(); renderModels(); } }, selected ? 'Выбрана' : 'Выбрать'))));
      }
      if (rows.length > 200) t.append(h('div', { class: 'hint', style: 'padding:10px 14px' }, `Показано 200 из ${rows.length}, уточните фильтр`));
    }
  }

  async function connect() {
    const info = selInfo(); const { prov, preset: pr } = info;
    const key = $('keyInput') ? $('keyInput').value.trim() : undefined;
    const input = { id: prov && prov.id, presetId: pr.id };
    const name = ($('nameInput') ? $('nameInput').value : '').trim(); if (name) input.name = name;
    if (ui.draft.baseUrl !== undefined) input.baseUrl = ui.draft.baseUrl;
    if (ui.draft.kind !== undefined) input.kind = ui.draft.kind;
    if (ui.draft.authStyle !== undefined) input.authStyle = ui.draft.authStyle;
    if (ui.draft.manual !== undefined) input.manualModels = ui.draft.manual.split(',').map((x) => x.trim()).filter(Boolean);
    if (key) input.apiKey = key;
    const msg = (kind, text) => { ui.msg = { sel: ui.sel, kind, text }; renderDetail(); };
    if (pr.needsKey && !key && !(prov && prov.hasKey)) return msg('bad', 'Вставьте API-ключ.');
    if (pr.id === 'custom' && !(input.baseUrl || (prov && prov.baseUrl))) return msg('bad', 'Укажите Base URL.');
    msg('wait', 'Проверяю связь и загружаю список моделей…');
    const saved = await api.saveProvider(input);
    ui.sel = saved.id; ui.draft = {};
    const p = await api.loadModels(saved.id);
    await refreshSettings();
    ui.msg = { sel: saved.id, ...(p.connected ? { kind: 'ok', text: `Связь есть · моделей: ${p.models.length}. Проверьте, какие из них рабочие.` } : { kind: 'bad', text: 'Нет связи: ' + p.error }) };
    renderSettings(); renderChrome();
    if (p.connected && p.models.length && p.models.length <= 12) checkAll(provById(saved.id), p.models.map((m) => m.id));
    else if (p.connected && pr.gateway) checkAll(provById(saved.id), p.models.slice(0, 3).map((m) => m.id));
  }
  async function loginBrowser() {
    const info = selInfo(); const prov = info.prov;
    const name = ($('nameInput') ? $('nameInput').value : '').trim();
    ui.login = true; renderDetail();
    const r = await api.loginOpenRouter({ id: prov ? prov.id : null, name: prov ? undefined : name });
    ui.login = false;
    await refreshSettings();
    if (r.ok) ui.sel = r.provider.id;
    ui.msg = { sel: ui.sel, ...(r.ok ? { kind: 'ok', text: `Вход выполнен, ключ получен · моделей: ${r.provider.models.length}` } : { kind: 'bad', text: r.error }) };
    renderSettings(); renderChrome();
    if (r.ok) { const p = provById(r.provider.id); const free = p.models.filter((m) => m.free).slice(0, 6).map((m) => m.id); if (free.length) checkAll(p, free); }
  }
  function getKey() {
    const pr = selInfo().preset;
    api.openExternal(pr.keyUrl); api.watchClipboard(pr.id); ui.watching = pr.id; renderDetail();
  }
  async function removeProvider() {
    const prov = selInfo().prov; if (!prov) return;
    S.settings = await api.deleteProvider(prov.id); ui.msg = null; ui.sel = null; openSettings('providers'); renderChrome();
  }
  async function checkOne(prov, id) {
    ui.checking = ui.checking || { providerId: prov.id, active: new Set(), done: 0, total: 0 };
    ui.checking.active.add(id); renderModels();
    await api.checkModel({ id: prov.id, model: id });
  }
  async function checkAll(prov, ids) {
    if (!prov) return;
    ui.checking = { providerId: prov.id, active: new Set(), done: 0, total: ids.length };
    renderModels();
    await api.checkAll({ id: prov.id, models: ids });
    ui.checking = null; await refreshSettings(); renderModels(); renderChrome();
    const p = provById(prov.id);
    if (p && ids.length > 1) toast(`Проверка завершена: рабочих моделей — ${p.models.filter((m) => m.check && m.check.ok).length}`);
  }
  function onCheckUpdate(u) {
    const prov = provById(u.providerId); if (!prov) return;
    const m = (prov.models || []).find((x) => x.id === u.model); if (m) m.check = u.check;
    if (ui.checking && ui.checking.providerId === u.providerId) { ui.checking.active.delete(u.model); ui.checking.done = Math.min(ui.checking.total, ui.checking.done + 1); }
    // если рабочей модели ещё нет — первая рабочая с инструментами выбирается сама
    const cur = (prov.models || []).find((x) => x.id === prov.model);
    if (u.check.ok && u.check.tools && (!prov.model || !cur || (cur.check && !cur.check.ok))) {
      prov.model = u.model;
      api.setActive({ id: prov.id, model: u.model }).then((s) => { S.settings = s; renderChrome(); });
    }
    if (!$('settings').hidden && ui.tab === 'providers') renderModels();
    renderChrome();
  }

  // ---------- вкладка «Общие» ----------
  function renderGeneral(body, only) { renderGeneralFull(body); if (only) filterSections(body.querySelector('.secbody'), only); }
  function renderGeneralFull(body) {
    const s = S.settings; const wrap = h('div', { class: 'secbody' }); body.append(wrap);
    const save = async (patch) => { S.settings = (await api.setSettings(patch)).settings; applyLook(); renderChrome(); if (patch.look) renderSettings(); };
    const row = (title, desc, control) => h('div', { class: 'sec-row' }, h('div', {}, h('div', { class: 't' }, title), desc ? h('div', { class: 'd' }, desc) : null), control);
    const seg = (opts, cur, on) => h('div', { class: 'seg' }, ...opts.map(([v, t]) => h('button', { class: cur === v ? 'on' : '', onclick: async () => { await on(v); renderSettings(); } }, t)));
    const sw = (checked, on) => h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked, onchange: (e) => on(e.target.checked) }), h('span'));
    const num = (val, min, max, step, on, ph) => h('input', { class: 'ctl num', type: 'number', min, max, step, value: val ?? '', placeholder: ph || '', onchange: (e) => on(e.target.value) });
    const n = eligibleCount();
    const voices = (window.speechSynthesis ? speechSynthesis.getVoices() : []).filter((v) => /^(ru|en)/i.test(v.lang));

    wrap.append(
      h('h3', { class: 'sh' }, 'Авто-режим'),
      row('Сам выбирать модель под задачу', `Простой вопрос — быстрая модель, сложная задача — самая сильная. Выбирает из проверенных рабочих моделей с инструментами (сейчас: ${n}). Если модель отвечает ошибкой или лимит закончился, пробует следующую и продолжает задачу.`,
        sw(!!s.auto.enabled, async (v) => { await save({ auto: { enabled: v } }); renderSettings(); })),
      row('Умный подбор', 'Авто-режим следит за остатками лимитов, ошибками и паузами: если у модели кончился лимит, она откладывается и задачи уходят другим провайдерам; нагрузка распределяется, лёгкие задачи идут туда, где больше свободного лимита, тяжёлые — к самым сильным моделям.', sSwitch(!(s.auto && s.auto.smart === false), (v) => save({ auto: { smart: v } }))),
      row('Приоритет', 'Что важнее при выборе модели', seg([['balanced', 'Баланс'], ['free', 'Бесплатные'], ['quality', 'Качество']], s.auto.prefer, (v) => save({ auto: { prefer: v } }))),
      row('Jarvis Free для самых простых вопросов', 'Экономит лимиты ваших ключей, но Jarvis медленнее и менее надёжен. Выключено — Jarvis включается только как запасной вариант.', sw(!!s.auto.orbitForSimple, (v) => save({ auto: { orbitForSimple: v } }))),
      row('Резервные аккаунты и Jarvis как последний шанс', 'Если у аккаунта закончился лимит или он вернул ошибку — переключиться на другой аккаунт того же провайдера, а в крайнем случае — на Jarvis Free.', sw(s.failover !== false, (v) => save({ failover: v }))),
      row('Одновременно работающих агентов', 'Сколько агентов (включая помощников главного) могут работать параллельно. На слабом ПК и с бесплатными моделями лучше 2–3.', seg([[1, '1'], [2, '2'], [3, '3'], [4, '4'], [6, '6']], s.maxAgents || 3, (v) => save({ maxAgents: v }))),
      row('Курсоры агентов на экране', 'У каждого агента свой цветной курсор с именем: видно, куда он двигает мышь и нажимает; при снимке экрана по краям мигает рамка «взгляда». Окна маленькие и не мешают работе мыши.', sSwitch(!(s.look && s.look.agentCursor === false), (v) => save({ look: { agentCursor: v } }))),
      row('Имя ассистента', 'Характер задаётся в поле своих инструкций.', h('input', { class: 'ctl', value: (s.look && s.look.name) || '', placeholder: 'Jarvis', onchange: (e) => save({ look: { name: e.target.value } }) })),
      row('Свой цвет', null, h('input', { type: 'color', value: s.look && s.look.color || '#8c6cf5', onchange: (e) => save({ look: { color: e.target.value } }) })),
      row('Шрифт', null, seg([['', 'Обычный'], ['system', 'Системный'], ['serif', 'С засечками'], ['mono', 'Моно']], (s.look && s.look.font) || '', (v) => save({ look: { font: v } }))),
      row('Боковая панель', null, seg([['left', 'Слева'], ['right', 'Справа']], (s.look && s.look.side) || 'left', (v) => save({ look: { side: v } }))),
      row('Размер кружочка Live', null, seg([[96, 'S'], [124, 'M'], [170, 'L'], [220, 'XL']], s.live.orbSize || 124, (v) => save({ live: { orbSize: v } }))),
      row('Цвет кружочка', null, h('input', { type: 'color', value: s.live.orbColor || '#8c6cf5', onchange: (e) => save({ live: { orbColor: e.target.value } }) })),
      row('Скорость кружочка', null, seg([[0.5, 'Медленно'], [1, 'Обычно'], [2, 'Быстро']], s.live.orbSpeed || 1, (v) => save({ live: { orbSpeed: v } }))),
      row('Эффект кружочка', null, seg([['particles', 'Частицы'], ['rings', 'Кольца'], ['none', 'Нет']], s.live.orbFx || 'particles', (v) => save({ live: { orbFx: v } }))),
      row('Режим плана', 'Сначала план, действия только после вашего согласия.', sSwitch(!!s.planMode, (v) => save({ planMode: v }))),
      row('Повторы при перегрузке', 'Если все модели заняты или упёрлись в лимит — подождать и повторить (раз). 0 — не повторять.', num(s.retryRounds, 0, 5, 1, (v) => save({ retryRounds: v }))),

      h('h3', { class: 'sh' }, 'Генерация'),
      row('Уровень рассуждения', 'Для моделей, умеющих «думать» (OpenAI o/gpt-5, Gemini 2.5+, DeepSeek-R1, Qwen3, Grok и др.). Меньше рассуждения — быстрее ответ. «Авто»: в авто-режиме подбирается по сложности задачи.',
        seg([['auto', 'Авто'], ['off', 'Выкл'], ['low', 'Низкий'], ['medium', 'Средний'], ['high', 'Высокий']], s.reasoning, (v) => save({ reasoning: v }))),
      row('Температура', 'Пусто — по умолчанию у модели. Ниже — точнее, выше — разнообразнее (0–2).', num(s.temperature, 0, 2, 0.1, (v) => save({ temperature: v }), 'авто')),
      row('Максимум токенов в ответе', 'Ограничение длины одного ответа модели.', num(s.maxTokens, 256, 64000, 256, (v) => save({ maxTokens: v }))),
      row('Потоковая передача ответа', 'Показывать ответ по мере генерации. Выключите, если провайдер сбоит со стримингом.', sw(s.stream !== false, (v) => save({ stream: v }))),
      row('Язык ответов', null, seg([['auto', 'Как у вас'], ['ru', 'Русский'], ['en', 'English']], s.language, (v) => save({ language: v }))),

      h('h3', { class: 'sh' }, 'Голосовой ввод и Live-режим'),
      row('Провайдер распознавания речи', 'Нужен Groq (бесплатно) или OpenAI.', (() => {
        const sel = h('select', { class: 'ctl', onchange: (e) => save({ voice: { providerId: e.target.value } }) }, h('option', { value: '' }, 'Автоматически (Groq или OpenAI)'), ...s.providers.map((p) => h('option', { value: p.id }, p.name)));
        sel.value = s.voice.providerId || ''; return sel; })()),
      row('Модель распознавания', 'Пусто — подберётся сама (whisper)', h('input', { class: 'ctl', placeholder: 'whisper-large-v3-turbo', value: s.voice.model || '', onchange: (e) => save({ voice: { model: e.target.value.trim() } }) })),
      row('Язык речи', null, (() => {
        const sel = h('select', { class: 'ctl', onchange: (e) => save({ voice: { language: e.target.value } }) },
          ...[['ru', 'Русский'], ['en', 'English'], ['uk', 'Українська'], ['de', 'Deutsch'], ['fr', 'Français'], ['es', 'Español'], ['', 'Определять автоматически']].map(([v, t]) => h('option', { value: v }, t)));
        sel.value = s.voice.language ?? 'ru'; return sel; })()),
      row('Голос Live', 'Edge — бесплатно, без ключа, русский/английский/армянский. ElevenLabs — по ключу. Если не сработает или нет интернета, говорит голос Windows.', (() => {
        const sel = h('select', { class: 'ctl', onchange: (e) => save({ live: { tts: e.target.value } }) }, ...[['edge', 'Edge (по умолчанию)'], ['eleven', 'ElevenLabs'], ['windows', 'Только голос Windows']].map(([v, t]) => h('option', { value: v }, t)));
        sel.value = s.live.tts || 'edge'; return sel; })()),
      row('Ключ ElevenLabs', 'Нужен, только если выбран ElevenLabs. Хранится зашифрованным.', h('input', { class: 'ctl', type: 'password', placeholder: s.live.elevenKey ? '•••  (сохранён)' : 'xi-api-key', onchange: (e) => { if (e.target.value) save({ live: { elevenKey: e.target.value } }); } })),
      row('ID голоса ElevenLabs', 'Пусто — стандартный голос.', h('input', { class: 'ctl', value: s.live.elevenVoice || '', onchange: (e) => save({ live: { elevenVoice: e.target.value } }) })),
      row('Озвучивать ответы в чате', 'После каждого ответа Jarvis произносит его вслух (русский, английский, армянский). Остановить можно кнопкой у сообщения. Также у любого ответа есть своя кнопка озвучки.', sSwitch(!!(s.live && s.live.autoSpeak), (v) => save({ live: { autoSpeak: v } }))),
      row('Озвучивать ответы в Live-режиме', 'Выключите — ответы только текстом.', sw(s.live.speak !== false, (v) => save({ live: { speak: v } }))),
      row('Голос ответа', voices.length ? 'Голоса, установленные в Windows (Параметры → Время и язык → Речь).' : 'Список голосов появится после загрузки; используется голос по умолчанию.', (() => {
        const sel = h('select', { class: 'ctl', onchange: (e) => save({ live: { voice: e.target.value } }) }, h('option', { value: '' }, 'По умолчанию (русский)'), ...voices.map((v) => h('option', { value: v.name }, `${v.name} (${v.lang})`)));
        sel.value = s.live.voice || ''; return sel; })()),
      row('Скорость речи', null, num(s.live.rate, 0.5, 2, 0.1, (v) => save({ live: { rate: v } }))),
      row('Пауза, завершающая фразу, мс', 'Сколько тишины считать концом вашей реплики в Live-режиме (500–3000).', num(s.live.pauseMs, 500, 3000, 100, (v) => save({ live: { pauseMs: v } }))),
      row('Горячая клавиша Ctrl+Alt+Space', 'Открывает и закрывает Live-окно из любого приложения.', sw(s.live.hotkey !== false, (v) => save({ live: { hotkey: v } }))),

      h('h3', { class: 'sh' }, 'Агент'),
      row('Свои инструкции', 'Добавляются ко всем чатам: стиль ответов, язык, ваши привычки.', h('textarea', { class: 'ctl wide', rows: 3, placeholder: 'Например: отвечай кратко, я работаю на Windows и пишу на C#', onchange: (e) => save({ customInstructions: e.target.value }) }, s.customInstructions || '')),
      row('Быстро завершать простые команды', 'После «открой / закрой программу» не ждать ещё один ответ модели — сразу сообщить результат.', sw(s.fastFinish !== false, (v) => save({ fastFinish: v }))),
      row('Разрешать правки файлов без вопроса', 'Запись и правка файлов внутри рабочей папки выполняются без подтверждения. Команды, git и управление ПК всё равно спрашивают. Включайте осознанно.', sw(!!s.autoApproveFiles, (v) => save({ autoApproveFiles: v }))),
      row('Умный выбор инструментов', 'Модели отправляется только нужный набор инструментов: быстрее и дешевле. Остальные подключаются по смыслу запроса.', sw(s.smartTools !== false, (v) => save({ smartTools: v }))),
      row('Максимум шагов за задачу', 'Сколько действий агент может сделать подряд (5–100).', num(s.maxSteps, 5, 100, 1, (v) => save({ maxSteps: v }))),
      row('Тайм-аут ответа модели, сек', 'Если модель молчит дольше — запрос прерывается (20–600).', num(s.stepTimeoutSec, 20, 600, 5, (v) => save({ stepTimeoutSec: v }))),
      row('Тайм-аут команд по умолчанию, сек', 'Для PowerShell-команд агента (5–600).', num(s.commandTimeoutSec, 5, 600, 5, (v) => save({ commandTimeoutSec: v }))),
      row('Мигать в панели задач, когда нужно подтверждение', null, sw(s.notify !== false, (v) => save({ notify: v }))),

      h('h3', { class: 'sh' }, 'Аватар (Visi)'),
      (() => {
        const av = getAvCfg();
        const VUI = window.VisiUI;
        const figs = (window.VisiCore && window.VisiCore.FIGURE_NAMES) || Object.keys((VUI && VUI.FIGURES_META) || {});
        const heads = (window.VisiCore && window.VisiCore.HEAD_NAMES) || Object.keys((VUI && VUI.HEADS_META) || {});
        const bodies = (window.VisiCore && window.VisiCore.BODY_NAMES) || Object.keys((VUI && VUI.BODIES_META) || {});
        const feels = (window.VisiCore && window.VisiCore.FEELING_NAMES) || Object.keys((VUI && VUI.FEELINGS_META) || {});
        const pCv = h('canvas', { class: 'av-prev-cv', width: 240, height: 240 });
        const pCircle = h('canvas', { class: 'av-prev-circle-cv', width: 120, height: 120 });
        const prevBox = h('div', { class: 'av-studio-top' },
          h('div', { class: 'av-prev-card' },
            pCv,
            h('div', { class: 'av-prev-meta' },
              h('div', { class: 't' }, ((VUI && VUI.FIGURES_META[av.figure]?.name) || av.figure) + (av.head || av.body ? ' · кастом' : '')),
              h('div', { class: 'd' }, (VUI && VUI.FIGURES_META[av.figure]?.desc) || 'Живой WebGL-аватар joshkim456/visi'),
              h('div', { class: 'av-demo-btns' },
                h('button', { class: 'btn sm', onclick: () => AV.preview && AV.preview.feel('calm', { over: 0.35 }) }, 'Спокойный'),
                h('button', { class: 'btn sm', onclick: () => AV.preview && AV.preview.feel('curious', { over: 0.35 }) }, 'Любопытный'),
                h('button', { class: 'btn sm', onclick: () => AV.preview && AV.preview.feel('delighted', { over: 0.3 }) }, 'Радостный'),
                h('button', { class: 'btn sm', onclick: () => { if (!AV.preview) return; AV.preview.setActivity('working'); setTimeout(() => AV.preview && AV.preview.setActivity('idle'), 2400); } }, 'Шар (работа)'),
                h('button', { class: 'btn sm', onclick: () => AV.preview && AV.preview.greet() }, 'Привет')))),
          h('div', { class: 'av-prev-live' },
            h('div', { class: 'av-circle-sample' }, pCircle),
            h('div', { class: 'd' }, 'Кружок для Live')));
        setTimeout(() => {
          if (!VUI || !document.body.contains(pCv)) return;
          if (AV.preview) { AV.preview.destroy(); AV.preview = null; }
          AV.preview = VUI.createAvatarController(pCv, av, { framing: 'bust' });
          VUI.snapshot(av, { framing: av.liveFraming || 'face', size: 120 }).then((url) => {
            if (!url || !document.body.contains(pCircle)) return;
            const im = new Image(); im.onload = () => { const ctx = pCircle.getContext('2d'); if (ctx) { ctx.clearRect(0, 0, 120, 120); ctx.drawImage(im, 0, 0, 120, 120); } }; im.src = url;
          });
        }, 20);
        const grid = h('div', { class: 'av-fig-grid' }, ...figs.map((f) => {
          const im = h('img', { alt: f, class: 'av-fig-img' });
          if (VUI) VUI.snapshot({ ...av, figure: f, head: '', body: '' }, { framing: 'bust', size: 96 }).then((u) => { if (u) im.src = u; });
          const active = av.figure === f && !av.head && !av.body;
          return h('button', { class: 'av-fig-btn' + (active ? ' on' : ''), title: (VUI && VUI.FIGURES_META[f]?.desc) || f,
            onclick: async () => { await save({ avatar: { figure: f, head: '', body: '' } }); renderSettings(); } },
            im, h('span', {}, (VUI && VUI.FIGURES_META[f]?.name) || f));
        }));
        const headSel = h('select', { class: 'ctl', onchange: async (e) => { await save({ avatar: { head: e.target.value } }); renderSettings(); } },
          h('option', { value: '' }, 'По умолчанию'), ...heads.map((k) => h('option', { value: k }, (VUI && VUI.HEADS_META[k]) || k)));
        headSel.value = av.head || '';
        const bodySel = h('select', { class: 'ctl', onchange: async (e) => { await save({ avatar: { body: e.target.value } }); renderSettings(); } },
          h('option', { value: '' }, 'По умолчанию'), ...bodies.map((k) => h('option', { value: k }, (VUI && VUI.BODIES_META[k]) || k)));
        bodySel.value = av.body || '';
        const moodSel = h('select', { class: 'ctl', onchange: async (e) => { await save({ avatar: { restingMood: e.target.value } }); renderSettings(); } },
          ...feels.map((k) => h('option', { value: k }, (VUI && VUI.FEELINGS_META[k]) || k)));
        moodSel.value = av.restingMood || 'calm';
        const mkSlider = (val, onEnd) => {
          const out = h('span', { class: 'rv' }, Math.round(val * 100) + '%');
          const r = h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: val, class: 'range',
            oninput: (e) => { out.textContent = Math.round(+e.target.value * 100) + '%'; },
            onchange: (e) => onEnd(+e.target.value) });
          return h('div', { class: 'range-wrap' }, r, out);
        };
        return h('div', { class: 'av-studio' },
          prevBox,
          row('Включить живой аватар Visi', 'Анимированные WebGL-персонажи из joshkim456/visi (MIT). При отключении возвращаются обычные значки PNG.', sSwitch(av.enabled, async (v) => { await save({ avatar: { enabled: v } }); renderSettings(); })),
          h('div', { class: 'sec-row stack' }, h('div', { class: 't' }, 'Выберите персонажа'), grid),
          row('Своя комбинация: голова', 'Смешайте любую из 8 голов с любым из 7 тел (56 образов).', headSel),
          row('Своя комбинация: тело', null, bodySel),
          row('Настроение в покое', 'Эмоция, в которую аватар возвращается после ответа или задачи.', moodSel),
          row('Выразительность', 'Насколько сильно эмоции двигают лицо, голову и плечи.', mkSlider(av.expressiveness, (v) => save({ avatar: { expressiveness: v } }))),
          row('Высота шипов (при работе)', 'В форме шара и в ярких эмоциях.', mkSlider(av.spikiness, (v) => save({ avatar: { spikiness: v } }))),
          row('Режим в Live-окне', 'Кружочная версия Visi с подсветкой по звуку или классический шар.', seg([['visi', 'Visi (кружок)'], ['orb', 'Классический шар']], av.liveMode || 'visi', (v) => save({ avatar: { liveMode: v } }))),
          row('Кадрирование в Live-кружке', null, seg([['face', 'Крупно лицо'], ['bust', 'По пояс']], av.liveFraming || 'face', (v) => save({ avatar: { liveFraming: v } }))),
          row('Стиль кружка Live', null, seg([['glow', 'Свечение'], ['clean', 'Чистый'], ['minimal', 'Без рамки']], av.liveCircleStyle || 'glow', (v) => save({ avatar: { liveCircleStyle: v } }))),
          row('Следить взглядом за курсором', null, sSwitch(av.followPointer, (v) => save({ avatar: { followPointer: v } }))),
          row('Собираться в шар при работе инструментов', null, sSwitch(av.ballWhileWorking, (v) => save({ avatar: { ballWhileWorking: v } }))),
          row('Показывать на главном экране', null, sSwitch(av.showInWelcome, (v) => save({ avatar: { showInWelcome: v } }))),
          row('Показывать кружок в верхней панели', null, sSwitch(av.showInHeader, (v) => save({ avatar: { showInHeader: v } }))),
          row('Показывать иконку у ответов агента', null, sSwitch(av.showInMessages, (v) => save({ avatar: { showInMessages: v } }))));
      })(),

      h('h3', { class: 'sh' }, 'Интерфейс'),
      row('Цвет акцента', null, h('div', { class: 'swatches' }, ...Object.entries(ACCENTS).map(([k, c]) => h('button', { class: 'sw' + (s.accent === k ? ' on' : ''), title: k, style: `background:${c[0]}`, onclick: async () => { await save({ accent: k }); renderSettings(); } })))),
      h('div', { class: 'sec-row stack' }, h('div', {}, h('div', { class: 't' }, 'Значок Jarvis'), h('div', { class: 'd' }, 'Показывается в меню и на панели задач. Значок файла установщика и ярлыка на рабочем столе задаётся при сборке.')),
        h('div', { class: 'icon-grid' },
          h('button', { class: 'icon-opt' + (!(s.look && s.look.icon) ? ' on' : ''), title: 'Основной (JAI)', onclick: () => save({ look: { icon: 0 } }) }, h('img', { src: 'icons/main.png', alt: '' })),
          ...Array.from({ length: 16 }, (_, i) => h('button', { class: 'icon-opt' + ((s.look && s.look.icon) === i + 1 ? ' on' : ''), title: 'Вариант ' + (i + 1), onclick: () => save({ look: { icon: i + 1 } }) }, h('img', { src: `icons/icon-${i + 1}.png`, alt: '' }))))),
      row('Свечение поля ввода', 'Анимированная светящаяся рамка вокруг строки ввода, как в Gemini Live. Загорается, когда вы печатаете или агент работает. На слабом ПК лучше выключить.', sSwitch(!(s.look && s.look.glow === false), (v) => save({ look: { glow: v } }))),
      row('Жидкое стекло', 'Полупрозрачные размытые панели. На слабой видеокарте (например GeForce 210) может тормозить: оставьте 0, если окно лагает.', (() => {
        const val = h('span', { class: 'rv' }, (s.look && s.look.glass) || 0);
        const r = h('input', { type: 'range', min: 0, max: 100, step: 5, value: (s.look && s.look.glass) || 0, class: 'range',
          oninput: (e) => { val.textContent = e.target.value; S.settings.look = { ...(S.settings.look || {}), glass: +e.target.value }; applyLook(); },
          onchange: (e) => save({ look: { glass: +e.target.value } }) });
        return h('div', { class: 'range-wrap' }, r, val);
      })()),
      row('Фон приложения', 'Градиент и «аврора» лучше всего видны сквозь жидкое стекло.', seg([['plain', 'Ровный'], ['gradient', 'Градиент'], ['aurora', 'Аврора']], (s.look && s.look.bg) || 'plain', (v) => save({ look: { bg: v } }))),
      row('Скругление углов', null, seg([[8, 'Строгое'], [16, 'Мягкое'], [22, 'Круглое']], (s.look && s.look.radius) || 16, (v) => save({ look: { radius: v } }))),
      row('Размер интерфейса', null, seg([['sm', 'Мелкий'], ['md', 'Обычный'], ['lg', 'Крупный']], s.fontSize, (v) => save({ fontSize: v }))),
      row('Отправка сообщения', 'Стрелки ↑/↓ в поле ввода листают прежние сообщения, как в терминале.', seg([['enter', 'Enter'], ['ctrl-enter', 'Ctrl+Enter']], s.sendKey, (v) => save({ sendKey: v }))),

      h('h3', { class: 'sh' }, 'Данные'),
      row('Папка с данными', 'Настройки (ключи хранятся зашифрованными) и история чатов.', h('button', { class: 'btn', onclick: () => api.openDataFolder() }, 'Открыть')),
      row('Слабый ПК: без аппаратного ускорения', 'Отключает графическое ускорение. Помогает при сбоях, чёрных квадратах и мерцании окон на старой видеокарте. Применяется после перезапуска Jarvis.', sSwitch(!!(s.perf && s.perf.disableGpu), async (v) => { await save({ perf: { disableGpu: v } }); toast('Перезапустите Jarvis, чтобы применить'); })),
      row('Бэкап: ключи, настройки, чаты', 'Экспорт в файл и импорт обратно без повторного входа. Без пароля ключи в файле видны открытым текстом.', (() => {
        const pw = h('input', { class: 'ctl', type: 'password', placeholder: 'Пароль (от 8 символов)' });
        const done = (r, okMsg) => { if (r.ok) toast(okMsg(r)); else if (r.needPass) toast('Файл зашифрован: введите пароль'); else if (!r.canceled) toast(r.error || 'Ошибка'); };
        return h('div', { class: 'seg' }, pw,
          h('button', { class: 'btn', onclick: async () => { if (!pw.value) return toast('Введите пароль'); done(await api.exportBackup({ passphrase: pw.value }), (r) => 'Сохранено (зашифровано): ' + r.path); } }, 'Экспорт с паролем'),
          h('button', { class: 'btn', onclick: async () => { if (confirm('Файл будет открытым текстом, ключи видны. Продолжить?')) done(await api.exportBackup({}), (r) => 'Сохранено: ' + r.path); } }, 'Экспорт без пароля'),
          h('button', { class: 'btn primary', onclick: async () => { if (confirm('Импорт заменит текущие настройки и ключи. Продолжить?')) done(await api.importBackup({ passphrase: pw.value }), (r) => `Импортировано: провайдеров ${r.providers}, чатов ${r.chats}`); } }, 'Импорт'));
      })()),
      row('История чатов', null, h('button', { class: 'btn danger', onclick: async () => { if (confirm('Удалить все чаты? Агенты останутся. Это нельзя отменить.')) { S.chats = await api.clearChats(); S.chat = null; S.chatId = null; await newChat(); renderChats(); toast('Все чаты удалены'); } } }, 'Удалить все чаты')));
  }

  function renderSecurity(body) {
    const wrap = h('div', { class: 'secbody' }); body.append(wrap);
    const s = S.settings;
    wrap.append(
      h('div', { class: 'sec-row' }, h('div', {}, h('div', { class: 't' }, 'Полный самоконтроль (без вопросов)'), h('div', { class: 'd' }, 'Агент выполняет любые действия сам: PowerShell, скриншоты, мышь, запись и удаление файлов, MCP. Подтверждения не показываются. Права администратора по-прежнему спрашивают отдельно. Режим «Только чтение» его отключает.')),
        sSwitch(!!s.fullAutonomy, async (v) => {
          if (v && !confirm('ВНИМАНИЕ. Агент получит полный самоконтроль:\n\n• команды PowerShell и программы запускаются без вашего согласия;\n• файлы могут быть изменены и удалены без вопросов;\n• агент может управлять мышью и клавиатурой;\n• ошибка или неверная модель могут привести к потере данных.\n\nВключайте, только если доверяете модели и сделали резервные копии. Включить?')) { renderSettings(); return; }
          await saveSet({ fullAutonomy: v }); S.settings.fullAutonomy = v; renderChrome(); renderSettings();
        })),
      h('div', { class: 'sec-row' }, h('div', {}, h('div', { class: 't' }, 'Рабочая папка'), h('div', { class: 'd' }, S.workspace)),
        h('button', { class: 'btn', onclick: async () => { const p = await api.pickWorkspace(); if (p) { S.workspace = p; renderChrome(); renderSettings(); } } }, 'Выбрать…')),
      h('div', { class: 'sec-row' }, h('div', {}, h('div', { class: 't' }, 'Уровень доступа'), h('div', { class: 'd' }, 'Полный — все включённые инструменты, опасные спрашивают подтверждение. Только чтение — без записи, команд, git commit/push и управления ПК.')),
        h('div', { class: 'seg' }, ...[['full', 'Полный'], ['readonly', 'Только чтение']].map(([v, t]) => h('button', { class: s.access === v ? 'on' : '', onclick: async () => { const r = await api.setSettings({ access: v }); S.settings = r.settings; renderChrome(); renderSettings(); } }, t)))),
      h('div', { class: 'sec-row' }, h('div', {}, h('div', { class: 't' }, 'Доступ к файлам'), h('div', { class: 'd' }, 'Только рабочая папка — безопаснее. «Вся система» разрешает инструментам работать с любыми папками (каждая запись и удаление всё равно с подтверждением). Папка данных Jarvis с ключами закрыта всегда.')),
        h('div', { class: 'seg' }, ...[['workspace', 'Рабочая папка'], ['anywhere', 'Вся система']].map(([v, t]) => h('button', { class: (s.fsScope || 'workspace') === v ? 'on' : '', onclick: async () => { await saveSet({ fsScope: v }); renderSettings(); } }, t)))),
      h('div', { class: 'sec-row' }, h('div', {}, h('div', { class: 't' }, 'Команды от имени администратора'), h('div', { class: 'd' }, 'Включает инструмент run_admin: Windows покажет окно UAC, и вы подтверждаете каждый запуск. «Всегда в этой сессии» для него не действует. Выключено по умолчанию.')),
        sSwitch(!!s.allowAdmin, async (v) => { if (v && !confirm('Разрешить агенту запрашивать права администратора? Каждый запуск потребует вашего подтверждения и окна UAC.')) { renderSettings(); return; } await saveSet({ allowAdmin: v }); renderSettings(); })),
      h('div', { class: 'sec-row' }, h('div', {}, h('div', { class: 't' }, 'Скрывать секреты в выводе'), h('div', { class: 'd' }, 'Ключи API и токены в результатах инструментов заменяются на метку, прежде чем попасть модели.')),
        sSwitch(s.redactSecrets !== false, (v) => saveSet({ redactSecrets: v }))),
      h('div', { class: 'sec-row' }, h('div', {}, h('div', { class: 't' }, 'Разрешения «всегда в этой сессии»'), h('div', { class: 'd' }, 'Сбрасываются при закрытии приложения; здесь можно сбросить сразу.')),
        h('button', { class: 'btn', onclick: async () => { await api.resetSession(); toast('Разрешения сброшены'); } }, 'Сбросить')),
      h('div', { id: 'toolsBox' }));
    api.listTools().then((tools) => {
      const box = $('toolsBox'); if (!box) return;
      const groups = {}; for (const t of tools) (groups[t.category] ||= []).push(t);
      const names = { files: 'Файлы', shell: 'Команды', git: 'Git', web: 'Интернет', gui: 'Управление ПК', system: 'Система', admin: 'Администратор', mcp: 'MCP', general: 'Прочее' };
      for (const [cat, list] of Object.entries(groups)) {
        const g = h('div', { class: 'tgroup' }, h('h4', {}, names[cat] || cat));
        for (const t of list) {
          const on = s.toolToggles[t.name] !== false;
          g.append(h('label', { class: 'trow' }, h('input', { type: 'checkbox', checked: on, onchange: async (e) => { const tt = { ...S.settings.toolToggles, [t.name]: e.target.checked }; S.settings = (await api.setSettings({ toolToggles: tt })).settings; } }),
            h('code', {}, t.name), t.danger ? h('span', { class: 'w' }, 'спрашивает') : null, h('span', { class: 'tdesc' }, t.description)));
        }
        box.append(g);
      }
    });
  }

  // ---------- запуск ----------
  const SUGGESTIONS = [
    ['▤', 'Покажи, что в рабочей папке, и коротко опиши проект', 'Покажи, что лежит в рабочей папке, и коротко опиши проект.'],
    ['⌕', 'Найди все TODO в коде', 'Найди все TODO и FIXME в проекте и сгруппируй по файлам.'],
    ['⎇', 'Проверь git status и опиши изменения', 'Проверь git status и git diff, коротко опиши, что изменилось.'],
    ['◫', 'Сделай скриншот и опиши, что на экране', 'Сделай скриншот экрана и опиши, что на нём открыто.']
  ];

  async function init() {
    $('logoIcon').innerHTML = ico('star', 20); $('sparkBig').innerHTML = ico('star', 28); $('gearIcon').innerHTML = ico('gear', 16);
    $('pillChevron').innerHTML = ico('chev', 14); $('folderIcon').innerHTML = ico('folder', 14); $('shieldIcon').innerHTML = ico('shield', 14);
    $('closeSettings').innerHTML = ico('x', 16); $('plusBtn').innerHTML = ico('plus', 16); $('micBtn').innerHTML = ico('mic', 18); $('autoIcon').innerHTML = ico('star', 14);
    for (const [g, label, prompt] of SUGGESTIONS) $('suggestions').append(h('button', { class: 'sug', onclick: () => { $('input').value = prompt; autoGrow(); $('input').focus(); } }, h('b', {}, g), label));

    const st = await api.getState();
    Object.assign(S, { presets: st.presets, groups: st.groups, settings: st.settings, chats: st.chats, workspace: st.workspace, running: null });
    S.runs = new Set(Array.isArray(st.running) ? st.running : st.running ? [st.running] : []);
    const first = S.chats.find((c) => !c.agent);                                   // при запуске открываем обычный чат, а не чат агента
    if (first) { S.chat = await api.getChat(first.id); S.chatId = S.chat.id; } else { S.chat = await api.newChat(); S.chatId = S.chat.id; }
    S.running = S.runs.has(S.chatId) ? S.chatId : null;
    applyLook(); renderChrome(); renderChats(); renderFeed();
    if (!activeProvider()) openSettings('providers', 'new:openrouter');

    $('conv').addEventListener('scroll', () => { const c = $('conv'); stick = c.scrollHeight - c.scrollTop - c.clientHeight < 80; });
    $('newChat').onclick = newChat;
    $('chatSearch').addEventListener('input', renderChats);
    $('liveBtn').innerHTML = ico('orb', 18); $('exportBtn').innerHTML = ico('download', 17);
    $('liveBtn').onclick = () => api.openLive();
    $('exportBtn').onclick = async () => { if (!S.chat || !S.chat.history.length) return toast('Чат пуст'); const r = await api.exportChat(S.chatId); if (r.ok) toast('Сохранено: ' + r.path); else if (!r.canceled) toast(r.error || 'Не удалось сохранить'); };
    $('openSettings').onclick = () => openSettings('providers');
    $('welcomeConnect').onclick = () => openSettings('providers');
    $('closeSettings').onclick = closeSettings;
    $('settings').addEventListener('mousedown', (e) => { if (e.target === $('settings') && !SW) closeSettings(); });
    document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => { ui.tab = t.dataset.tab; $('paneSearch').value = ''; renderSettings(); }));
    $('paneSearch').addEventListener('input', applySearch);
    $('modelPill').onclick = (e) => { e.stopPropagation(); $('menu').hidden ? openModelMenu() : closeMenu(); };
    document.addEventListener('mousedown', (e) => { if (!$('menu').hidden && !$('menu').contains(e.target) && !$('modelPill').contains(e.target) && !$('plusBtn').contains(e.target)) closeMenu(); });
    $('wsChip').onclick = async () => { const p = await api.pickWorkspace(); if (p) { S.workspace = p; renderChrome(); toast('Рабочая папка: ' + p); } };
    $('accessChip').onclick = () => openSettings('security');
    $('sendBtn').onclick = () => { stopSpeak(); if (S.running) stopChat(false); else { if (S.paused) delete S.paused[S.chatId]; sendMessage(); } };
  $('pauseBtn').innerHTML = '<svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor"><path d="M7 5h4v14H7zm6 0h4v14h-4z"/></svg>'; $('pauseBtn').onclick = () => stopChat(true);
  $('resumeBtn').innerHTML = '<svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>'; $('resumeBtn').onclick = () => { if (S.paused) delete S.paused[S.chatId]; resumeUi(); continueRun(); };
    $('input').addEventListener('input', autoGrow);
    $('input').addEventListener('input', () => { if (!hSetting) hIdx = -1; });
    $('input').addEventListener('keydown', (e) => {
      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && historyKey(e)) { e.preventDefault(); return; }
      if (e.key !== 'Enter' || e.isComposing) return;
      const ctrlMode = S.settings.sendKey === 'ctrl-enter';
      if (ctrlMode ? e.ctrlKey : !e.shiftKey) { e.preventDefault(); sendMessage(); }
    });
    $('input').addEventListener('paste', (e) => {
      const it = [...(e.clipboardData ? e.clipboardData.items : [])].find((i) => i.type.startsWith('image/'));
      if (it) { e.preventDefault(); addImageFile(it.getAsFile()); }
    });
    document.addEventListener('dragover', (e) => e.preventDefault());
    document.addEventListener('drop', async (e) => {
      e.preventDefault();
      const paths = [];
      for (const f of [...(e.dataTransfer ? e.dataTransfer.files : [])]) { if (f.type.startsWith('image/')) addImageFile(f); else { const p = api.pathForFile(f); if (p) paths.push(p); } }
      if (paths.length) await addPaths(paths);
    });
    $('plusBtn').onclick = (e) => { e.stopPropagation(); $('menu').hidden ? openPlusMenu() : closeMenu(); };
    $('micBtn').onclick = toggleVoice;
    $('autoChip').onclick = toggleAuto;
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { if (!$('settings').hidden) closeSettings(); else if (!$('menu').hidden) closeMenu(); else if (rec && rec.state === 'recording') cancelVoice(); else if (S.running) stopChat(false); }
      if (e.ctrlKey && e.key.toLowerCase() === 'n') { e.preventDefault(); newChat(); }
    });
    document.addEventListener('click', (e) => {
      const a = e.target.closest('a[data-href]'); if (a) { e.preventDefault(); api.openExternal(a.dataset.href); return; }
      const b = e.target.closest('.copy');
      if (b) { copyToClipboard(b.closest('.code').querySelector('pre').textContent).then((ok) => { b.textContent = ok ? 'Скопировано' : 'Не вышло'; setTimeout(() => { b.textContent = 'Копировать'; }, 1400); }); }
    });

    // Самолечение: если главный процесс уже не выполняет задачу, а интерфейс всё ещё «ждёт» — сбрасываем.
    setInterval(async () => {
      if (!S.runs.size) return;
      const st2 = await api.getState(), live = new Set(Array.isArray(st2.running) ? st2.running : st2.running ? [st2.running] : []);
      let changed = false; for (const id of [...S.runs]) if (!live.has(id)) { S.runs.delete(id); changed = true; }
      if (changed) { if (!S.runs.has(S.chatId)) finishLive(); syncRunning(); renderChats(); refreshAgents(); }
    }, 4000);
    api.onQuestion(showQuestion);
    api.onQuestionClose(({ callId }) => closeQuestion(callId));
    api.onSettingsChanged((s2) => { S.settings = s2; applyLook(); renderChrome(); if (!$('settings').hidden) renderSettings(); });
    api.onMcpUpdate(() => { if (!$('settings').hidden && ui.tab === 'extensions' && !extUi.form && !extUi.importing) renderSettings(); });
    if (!SW) api.onAgentEvent(onAgentEvent);
    if (api.onSettingsPush) api.onSettingsPush((p) => {                       // настройки изменились в другом окне или агентом
      S.settings = p.settings; if (p.workspace) S.workspace = p.workspace; applyLook(); renderChrome();
      const typing = SW && document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) && $('settingsBody').contains(document.activeElement);
      if (SW && !$('settings').hidden && !typing) renderSettings();
    });
    if (api.onLocalProgress) api.onLocalProgress((p) => { locUi.prog = p; if (p.stage === 'done' || p.stage === 'error') { locUi.busy = false; if (ui.tab === 'local' && !$('settings').hidden) { renderSettings(); return; } } updateLocalProg(); });
    if (api.onSettingsGoto) api.onSettingsGoto(({ tab, sel }) => { if (SW) openSettingsHere(tab, sel); });
  if (api.onChatsUpdate) api.onChatsUpdate((list) => { S.chats = list; renderChats(); refreshAgents(); });
  $('tabChats').onclick = () => setView('chats'); $('tabAgents').onclick = () => setView('agents'); $('tabSched').onclick = () => setView('sched');
  if (api.onSchedUpdate) api.onSchedUpdate((l) => { S.sched = l; schedBadge(); if (S.view === 'sched') renderSched(); });
  api.schedList().then((l) => { S.sched = l; schedBadge(); }).catch(() => {});
    api.onCheckUpdate(onCheckUpdate);
    api.onClipboardKey(({ presetId, key }) => {
      ui.watching = null;
      const info = selInfo();
      if (info && info.preset && info.preset.id === presetId && !$('settings').hidden) { const k = $('keyInput'); if (k) { k.value = key; k.type = 'text'; } toast('Ключ найден в буфере обмена — подключаю'); connect(); }
    });
    $('input').focus();
  }
  init().then(() => { if (SW) { document.body.classList.add('settings-window'); const [, tab, sel] = location.hash.slice(1).split(':'); openSettingsHere(tab || 'providers', sel); } }).catch((e) => { document.body.append(h('pre', { style: 'color:#f88;padding:20px' }, 'Ошибка запуска: ' + (e.stack || e))); });
})();
