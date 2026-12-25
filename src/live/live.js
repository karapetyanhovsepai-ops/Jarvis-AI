'use strict';
/* global api */
// Live-режим: голосовой разговор с агентом. Шар реагирует на звук (микрофон — когда вы говорите;
// пульсация — когда агент отвечает). Слушает непрерывно: пауза в речи завершает фразу,
// фраза распознаётся, уходит агенту, ответ озвучивается, и снова слушаем.
(() => {
  const $ = (id) => document.getElementById(id);
  const TEST = new URLSearchParams(location.search).has('test');
  const ICON = {
    cc: 'M19 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm-8 7H9.5v-.5h-2v3h2V13H11v1a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1zm7 0h-1.5v-.5h-2v3h2V13H18v1a1 1 0 0 1-1 1h-3a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1z',
    star: 'M12 2l2.4 7.6L22 12l-7.6 2.4L12 22l-2.4-7.6L2 12l7.6-2.4z',
    pin: 'M14 4l6 6-2 1-3 3 .6 4.6-1.4 1.4-3.6-3.6L5 21l-1-1 5.6-6.6L6 9.8l1.4-1.4L12 9l3-3z',
    expand: 'M4 4h6v2H6v4H4zM14 4h6v6h-2V6h-4zM4 14h2v4h4v2H4zM18 14h2v6h-6v-2h4z',
    x: 'M6.4 5L5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12 19 6.4 17.6 5 12 10.6z',
    mic: 'M12 14a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v5a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11z',
    micOff: 'M4.3 3L3 4.3l5.6 5.6V11a3.4 3.4 0 0 0 4.6 3.2l1.5 1.5A5 5 0 0 1 7 11H5a7 7 0 0 0 6 6.92V21h2v-3.08c.9-.13 1.7-.45 2.4-.9L19.7 19 21 17.7zM15 6a3 3 0 0 0-5.9-.6L15 11.3zM17 11h2a7 7 0 0 1-.7 3L16.8 12.5c.1-.5.2-1 .2-1.5z',
    stop: 'M7 7h10v10H7z'
  };
  const svg = (d, s = 18) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24"><path d="${d}"/></svg>`;
  const ACCENTS = { violet: ['#8c6cf5', '#a88bff'], blue: ['#4c8dff', '#7fb0ff'], green: ['#2fb67a', '#5fd6a0'], orange: ['#e8883a', '#f5ab6b'], pink: ['#e0589a', '#f287bd'] };
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const S = {
    state: 'idle', muted: false, chatId: null, settings: null, started: false,
    stream: null, ctx: null, analyser: null, buf: null, rec: null, chunks: [], recStart: 0, mime: '',
    level: 0, noise: 0, aboveSince: 0, hearing: false, speechStart: 0, lastVoice: 0, listening: false, loudSince: 0,
    energy: 0, pulse: 0, running: false, doneWaiters: [], sending: false, speakQueue: 0, replyText: '', pending: null, rings: []
  };
  const pauseMs = () => (S.settings && S.settings.live && S.settings.live.pauseMs) || 1100;

  let noteT = 0;
  function showNote(msg) { const n = $('note'); n.textContent = msg; n.hidden = false; fit(); clearTimeout(noteT); noteT = setTimeout(() => { n.hidden = true; fit(); }, 9000); }
  let fitT = 0;
  function fit() {                              // окно: только шар; при субтитрах/подтверждении/ошибке расширяется и растёт вверх
    clearTimeout(fitT);
    fitT = setTimeout(() => {
      const cap = $('caption'); cap.classList.toggle('has', !!($('youLine').textContent || $('botLine').textContent));
      const wide = ($('shell').classList.contains('subs') && cap.classList.contains('has')) || !$('approve').hidden || S.state === 'error' || !$('note').hidden;
      if (typeof api.liveSize === 'function') api.liveSize({ w: wide ? 300 : 144, h: Math.ceil($('shell').getBoundingClientRect().height) });
    }, 60);
  }
  let visiCtrl = null;
  let visiToolBusy = false;
  function getAvatarCfg() {
    return (window.VisiUI && window.VisiUI.normalizeAvatar(S.settings && S.settings.avatar)) || { enabled: true, liveMode: 'visi', liveFraming: 'face', liveCircleStyle: 'glow', figure: 'visitor', restingMood: 'calm' };
  }
  function useVisiLive() {
    const a = getAvatarCfg();
    return !TEST && !!window.VisiUI && !!window.VisiCore && a.enabled && a.liveMode !== 'orb';
  }
  function syncVisiMode() {
    const ring = $('visiRing'), orb = $('orb');
    if (!ring || !orb) return;
    const cfg = getAvatarCfg();
    const want = useVisiLive();
    if (want) {
      if (!visiCtrl) {
        visiCtrl = window.VisiUI.createAvatarController($('visiCanvas'), cfg, { framing: cfg.liveFraming || 'face' });
      } else {
        visiCtrl.updateConfig(cfg, { framing: cfg.liveFraming || 'face' });
      }
      if (visiCtrl) {
        orb.hidden = true;
        ring.hidden = false;
        const sz = ((S.settings && S.settings.live && S.settings.live.orbSize) || 124) + 'px';
        ring.style.width = ring.style.height = sz;
        ring.classList.remove('style-glow', 'style-clean', 'style-minimal');
        ring.classList.add('style-' + (cfg.liveCircleStyle || 'glow'));
        syncVisiState(S.state);
        return;
      }
    }
    if (visiCtrl) { visiCtrl.destroy(); visiCtrl = null; }
    ring.hidden = true;
    orb.hidden = false;
  }
  function syncVisiState(st) {
    const ring = $('visiRing');
    if (!ring) return;
    const pal = PALETTE[st] || PALETTE.idle;
    ring.style.setProperty('--ring', pal[0]);
    ring.style.setProperty('--ring2', pal[1]);
    ring.classList.toggle('st-thinking', st === 'thinking' || st === 'transcribing');
    ring.classList.toggle('st-hearing', st === 'hearing');
    ring.classList.toggle('st-speaking', st === 'speaking');
    ring.classList.toggle('st-muted', !!S.muted);
    ring.title = $('stateText').textContent || 'Голосовой аватар Visi';
    if (!visiCtrl) return;
    const mood = getAvatarCfg().restingMood || 'calm';
    if (S.pending) { visiCtrl.setActivity('listening'); visiCtrl.feel('unsure', { over: 0.35 }); return; }
    if (S.muted) { visiCtrl.setActivity('idle'); visiCtrl.feel('deflated', { over: 0.5 }); return; }
    if (st === 'hearing') { visiCtrl.setActivity('listening'); visiCtrl.feel('curious', { over: 0.25 }); }
    else if (st === 'listening') { visiCtrl.setActivity('listening'); visiCtrl.feel(mood, { over: 0.45 }); }
    else if (st === 'transcribing') { visiCtrl.setActivity('thinking'); visiCtrl.feel('curious', { over: 0.3 }); }
    else if (st === 'thinking') { visiCtrl.setActivity(visiToolBusy ? 'working' : 'thinking'); visiCtrl.feel('curious', { over: 0.4 }); }
    else if (st === 'speaking') { visiCtrl.setActivity('speaking'); visiCtrl.feel('warm', { over: 0.35 }); }
    else if (st === 'error') { visiCtrl.setActivity('idle'); visiCtrl.feel('startled', { over: 0.25, hold: 2.2 }); }
    else { visiCtrl.setActivity('idle'); visiCtrl.feel(mood, { over: 0.5 }); }
  }
  function setState(st, text) {
    S.state = st;
    const el = $('stateText');
    el.dataset.state = st; el.className = 'state ' + st;
    const labels = { idle: 'Нажмите на аватар, чтобы начать', listening: 'Слушаю…', hearing: 'Слышу вас…', transcribing: 'Распознаю…', thinking: 'Думаю…', speaking: 'Говорю…', error: 'Ошибка' };
    el.textContent = text || labels[st] || '';
    $('orb').title = el.textContent;
    syncVisiState(st);
    fit();
  }
  const hint = (t) => { $('hint').textContent = t || 'Говорите — пауза завершает фразу · Esc — закрыть'; };

  // ---------- микрофон и уровень звука ----------
  function readLevel() {
    if (TEST) return Number(window.__level || 0);
    if (!S.analyser) return 0;
    S.analyser.getByteTimeDomainData(S.buf);
    let sum = 0;
    for (let i = 0; i < S.buf.length; i++) { const v = (S.buf[i] - 128) / 128; sum += v * v; }
    return Math.min(1, Math.sqrt(sum / S.buf.length) * 5);
  }

  async function openMic() {
    if (S.stream) return true;
    try {
      S.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (e) { setState('error', 'Нет доступа к микрофону'); hint('Разрешите микрофон в настройках Windows (Конфиденциальность → Микрофон)'); return false; }
    if (!TEST) {
      S.ctx = new (window.AudioContext || window.webkitAudioContext)();
      const src = S.ctx.createMediaStreamSource(S.stream);
      S.analyser = S.ctx.createAnalyser(); S.analyser.fftSize = 1024; S.analyser.smoothingTimeConstant = 0.3;
      S.buf = new Uint8Array(S.analyser.fftSize); src.connect(S.analyser);
    }
    S.mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'].find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
    return true;
  }
  function closeMic() {
    try { S.stream && S.stream.getTracks().forEach((t) => t.stop()); S.ctx && S.ctx.close(); } catch { /* ок */ }
    S.stream = S.ctx = S.analyser = null;
  }

  function startRecorder() {
    try { if (S.rec && S.rec.state !== 'inactive') S.rec.stop(); } catch { /* уже остановлен */ }
    S.chunks = [];
    S.rec = new MediaRecorder(S.stream, S.mime ? { mimeType: S.mime } : undefined);
    S.rec.ondataavailable = (e) => { if (e.data && e.data.size) S.chunks.push(e.data); };
    S.rec.start(); S.recStart = performance.now();
  }
  function stopRecorder() {
    return new Promise((resolve) => {
      const r = S.rec; if (!r || r.state === 'inactive') return resolve(null);
      r.onstop = () => { const type = r.mimeType || S.mime || 'audio/webm'; resolve(new Blob(S.chunks, { type })); };
      r.stop();
    });
  }
  async function restartRecorder() { await stopRecorder(); if (S.listening) startRecorder(); }

  async function beginListening() {
    if (S.muted || !(await openMic())) return;
    S.hearing = false; S.aboveSince = 0; S.listening = true;
    startRecorder(); setState('listening'); hint();
  }
  function stopListening() { S.listening = false; S.hearing = false; }

  // Обнаружение речи по уровню звука: адаптивный порог над шумом, пауза завершает фразу.
  function vadTick() {
    const lvl = readLevel(); S.level = lvl;
    const now = performance.now();
    if (S.muted) return;
    const thr = Math.max(0.05, S.noise * 2.2 + 0.02);
    if (S.state === 'speaking') {   // перебить ответ голосом
      if (S.settings.live && S.settings.live.bargeIn === false) return;
      if (lvl > Math.max(0.14, thr * 2.2)) { S.loudSince ||= now; if (now - S.loudSince > 500) { S.loudSince = 0; interrupt(true); } } else S.loudSince = 0;
      return;
    }
    if (!S.listening) return;
    if (!S.hearing) {
      if (lvl > thr) { S.aboveSince ||= now; if (now - S.aboveSince > 110) { S.hearing = true; S.speechStart = now; S.lastVoice = now; setState('hearing'); } }
      else { S.aboveSince = 0; S.noise = S.noise * 0.97 + lvl * 0.03; if (now - S.recStart > 8000) restartRecorder(); }
    } else {
      if (lvl > thr * 0.8) S.lastVoice = now;
      if (now - S.lastVoice > pauseMs()) endUtterance();
    }
  }

  async function endUtterance() {
    const dur = performance.now() - S.speechStart - pauseMs();
    stopListening();
    const blob = await stopRecorder();
    if (dur < 350 || !blob || blob.size < 1200) { beginListening(); return; }   // щелчок или шум
    setState('transcribing');
    const r = await api.transcribe({ data: new Uint8Array(await blob.arrayBuffer()), mime: blob.type, auto: true });
    if (!r.ok) { setState('error', 'Не удалось распознать'); hint(r.error); return setTimeout(beginListening, 2500); }
    const text = (r.text || '').trim();
    // Whisper на тишине иногда «выдумывает» фразы — отбрасываем типичные.
    if (text.length < 2 || /^(продолжение следует|субтитры|спасибо за просмотр|thanks for watching|subtitles|редактор субтитров)/i.test(text)) { beginListening(); return; }
    handleUtterance(text);
  }

  // ---------- разговор с агентом ----------
  const YES = /^\s*(да|ага|угу|давай|разреша|ок(ей)?\b|хорошо|конечно|делай|yes|yeah|sure|go ahead)/i;
  const NO = /^\s*(нет|не надо|не нужно|отмен|стоп|запрещ|no\b|nope|cancel)/i;
  const ALWAYS = /всегда|всё разреши|always/i;

  async function handleUtterance(text) {
    $('youLine').textContent = 'Вы: ' + text; fit();
    if (S.pending) {   // ждём подтверждения — понимаем «да / нет» голосом
      if (NO.test(text)) { decide('deny'); return; }
      if (YES.test(text)) { decide(ALWAYS.test(text) ? 'session' : 'once'); return; }
      hint('Скажите «да» или «нет» — или нажмите кнопку'); beginListening(); return;
    }
    $('botLine').textContent = ''; S.replyText = '';
    setState('thinking'); S.sending = true;
    if (S.running) { api.stop(); await new Promise((res) => { S.doneWaiters.push(res); setTimeout(res, 3000); }); }   // новая реплика прерывает прошлую задачу
    const r = await api.send({ chatId: S.chatId, text, live: true });
    S.sending = false;
    if (!r.ok) { setState('error', r.error); setTimeout(beginListening, 3500); return; }
    S.running = true;
  }

  function onAgent(ev) {
    if (!ev || ev.chatId !== S.chatId) return;
    switch (ev.type) {
      case 'status': hint(ev.text); break;
      case 'assistant-start': S.replyText = ''; break;
      case 'assistant-delta': S.replyText += ev.text; $('botLine').textContent = S.replyText; $('botLine').scrollIntoView({ block: 'end' }); fit(); break;
      case 'assistant-end': $('botLine').textContent = ev.text || S.replyText; speak(ev.text || S.replyText); break;
      case 'approval': showApproval(ev); break;
      case 'tool':
        visiToolBusy = ev.state === 'running' || ev.state === 'pending';
        if (ev.state === 'running' || ev.state === 'ok' || ev.state === 'denied' || ev.state === 'error') hideApproval();
        syncVisiState(S.state);
        break;
      case 'error': visiToolBusy = false; setState('error', 'Ошибка'); $('botLine').textContent = ev.text; speak('Произошла ошибка. ' + String(ev.text).slice(0, 120)); break;
      case 'limit': $('botLine').textContent += '\nДостигнут лимит шагов. Скажите «продолжай».'; break;
      case 'done': visiToolBusy = false; S.running = false; S.doneWaiters.splice(0).forEach((f) => f()); afterRun(); break;
    }
  }

  function afterRun() {
    hint();
    if (S.sending) return;   // сейчас отправляется новая реплика — не начинаем слушать поверх
    if (S.speakQueue === 0 && !['error'].includes(S.state)) beginListening();
    else if (S.state === 'error') setTimeout(beginListening, 3500);
  }

  // ---------- подтверждение действий ----------
  function showApproval(ev) {
    S.pending = ev.callId;
    $('askText').textContent = 'Разрешить действие? Скажите «да» или «нет»';
    $('askPreview').textContent = ev.preview || ev.name;
    $('approve').hidden = false; fit();
    speak('Нужно разрешение. ' + String(ev.preview || ev.name).replace(/\s+/g, ' ').slice(0, 90));
    if (S.speakQueue === 0) beginListening();   // слушаем «да / нет»; при озвучивании — сразу после неё
  }
  function hideApproval() { S.pending = null; $('approve').hidden = true; fit(); }
  function decide(d) {
    const id = S.pending; if (!id) return;
    hideApproval(); stopListening(); stopRecorder(); api.approve(id, d); setState('thinking');
  }

  // ---------- озвучивание ----------
  function cleanForSpeech(t) {
    return String(t || '').replace(/```[\s\S]*?```/g, ' (код опущен) ').replace(/`([^`]+)`/g, '$1').replace(/https?:\/\/\S+/g, ' ссылка ')
      .replace(/[*_#>|~]+/g, ' ').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim();
  }
  function chunks(text) {   // Chromium обрывает очень длинные реплики — режем по предложениям
    const out = []; let cur = '';
    for (const s of text.split(/(?<=[.!?…])\s+/)) { if ((cur + ' ' + s).length > 220 && cur) { out.push(cur); cur = s; } else cur = cur ? cur + ' ' + s : s; }
    if (cur) out.push(cur); return out;
  }
  const textLang = (t) => (/[\u0531-\u058F]/.test(t) ? 'hy' : /[\u0400-\u04FF]/.test(t) ? 'ru' : 'en');
  function pickVoice(t) {
    const vs = (window.speechSynthesis && speechSynthesis.getVoices()) || [];
    const want = S.settings && S.settings.live && S.settings.live.voice, lg = textLang(t || '');
    const w = vs.find((v) => v.name === want);
    return (w && w.lang.toLowerCase().startsWith(lg) ? w : null) || vs.find((v) => v.lang.toLowerCase().startsWith(lg)) || null;
  }
  let curAudio = null;
  const fetchAudio = (t) => (TEST ? null : api.ttsSpeak({ text: t }).catch(() => ({ ok: false })));
  function playAudio(r) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(new Blob([r.data], { type: r.mime })); const a = new Audio(url); curAudio = a;
      const iv = setInterval(() => { S.pulse = 1; }, 120);
      const fin = (ok) => { clearInterval(iv); URL.revokeObjectURL(url); if (curAudio === a) curAudio = null; resolve(ok); };
      a.onended = () => fin(true); a.onerror = () => fin(false);
      a.play().catch(() => fin(false));
    });
  }
  async function speakChunk(t, pre) {
    if (TEST) { (window.__spoken ||= []).push(t); return new Promise((r) => setTimeout(r, window.__ttsMs || 60)); }
    const r = await pre;
    if (r && r.error && !S.ttsNoted) { S.ttsNoted = true; showNote('Голос Edge недоступен: ' + r.error + (r.ok ? '. Говорит запасной голос Google.' : '. Говорит голос Windows.')); }
    if (r && r.ok && await playAudio(r)) return;                          // Edge / Google / ElevenLabs
    return new Promise((resolve) => {                                      // запасной вариант: голос Windows
      const u = new SpeechSynthesisUtterance(t);
      const v = pickVoice(t); if (v) u.voice = v;
      u.lang = (v && v.lang) || { hy: 'hy-AM', ru: 'ru-RU', en: 'en-US' }[textLang(t)]; u.rate = (S.settings.live && S.settings.live.rate) || 1;
      u.onboundary = () => { S.pulse = 1; }; u.onstart = () => { S.pulse = 1; };
      let done = false; const fin = () => { if (!done) { done = true; clearTimeout(guard); resolve(); } };
      u.onend = fin; u.onerror = fin;
      const guard = setTimeout(fin, 8000 + t.length * 110);
      speechSynthesis.speak(u);
    });
  }
  let speakChain = Promise.resolve(), speakGen = 0;
  function speak(text) {
    const settings = S.settings && S.settings.live;
    if (settings && settings.speak === false) return;
    const parts = chunks(cleanForSpeech(text)); if (!parts.length) return;
    const gen = speakGen;
    stopListening(); S.speakQueue += parts.length;
    setState('speaking');
    for (const p of parts) {
      const pre = fetchAudio(p);
      speakChain = speakChain.then(async () => {
        if (gen === speakGen) await speakChunk(p, pre);
        S.speakQueue = Math.max(0, S.speakQueue - 1);
        if (S.speakQueue === 0 && gen === speakGen) {
          if (S.pending) beginListening();           // ждём «да / нет» — слушаем
          else if (S.running) setState('thinking');  // агент ещё работает
          else beginListening();
        }
      });
    }
  }
  let beepCtx = null;
  function beep(on) {                          // короткий сигнал: вверх — микрофон включён, вниз — выключен
    if (TEST || (S.settings.live && S.settings.live.sounds === false)) return;
    try {
      beepCtx = beepCtx || new (window.AudioContext || window.webkitAudioContext)();
      const t = beepCtx.currentTime, o = beepCtx.createOscillator(), g = beepCtx.createGain();
      o.type = 'sine'; o.frequency.setValueAtTime(on ? 660 : 520, t); o.frequency.linearRampToValueAtTime(on ? 880 : 380, t + 0.12);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      o.connect(g); g.connect(beepCtx.destination); o.start(t); o.stop(t + 0.18);
    } catch { /* звук не критичен */ }
  }
  let badgeT = 0;
  function showBadge(off) {                    // значок на шаре: красный «выключен» остаётся, зелёный «включён» гаснет сам
    const b = $('badge'); clearTimeout(badgeT); b.hidden = false; b.className = 'badge ' + (off ? 'off' : 'on');
    b.innerHTML = svg(off ? ICON.micOff : ICON.mic, 22); b.title = off ? 'Микрофон выключен' : 'Микрофон включён';
    if (!off) badgeT = setTimeout(() => { b.hidden = true; }, 1300);
  }
  function flashBadge() { showBadge(false); }
  function haltAll() {                         // удержание шара: тишина, остановка агента, микрофон выключен
    cancelSpeech(); if (S.running) { try { api.stop(); } catch { /* ок */ } }
    S.running = false; hideApproval();
    if (S.muted) setState('idle', 'Микрофон выключен'); else if (S.started) beginListening();
  }
  function cancelSpeech() {
    speakGen++; S.speakQueue = 0; speakChain = Promise.resolve();
    try { window.speechSynthesis && speechSynthesis.cancel(); } catch { /* ок */ }
    if (curAudio) { const a = curAudio; curAudio = null; a.pause(); if (a.onended) a.onended(); }
  }
  function interrupt(byVoice) {
    cancelSpeech();
    if (S.running && !byVoice) api.stop();
    S.running = S.running && byVoice;
    beginListening();
    if (byVoice && S.listening) { S.hearing = true; S.speechStart = performance.now() - 300; S.lastVoice = performance.now(); setState('hearing'); }
  }

  // ---------- шар ----------
  const canvas = $('orb'), g = canvas.getContext('2d');
  const W = canvas.width, C = W / 2;
  const PALETTE = {
    idle: ['#7a63d9', '#3d5fd0'], listening: ['#8c6cf5', '#4c8dff'], hearing: ['#b08dff', '#3fd0ff'],
    transcribing: ['#8c6cf5', '#e0b341'], thinking: ['#e0b341', '#8c6cf5'], speaking: ['#46c28a', '#4c8dff'], error: ['#f06a6a', '#8c3a5a']
  };
  let t0 = performance.now(), colorA = [140, 108, 245], colorB = [76, 141, 255];
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
  const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;

  function orbExtras(now) {                             // размер, эффекты вокруг шара
    const c = S.settings.live || {}, px = (c.orbSize || 124) + 'px'; if (canvas.style.width !== px) canvas.style.width = canvas.style.height = px;
    const fx = c.orbFx || 'particles', col = c.orbColor || PALETTE.listening[0], t = (now / 1000) * (c.orbSpeed || 1);
    const flt = c.orbColor ? `drop-shadow(0 0 8px ${col})` : ''; if (canvas.style.filter !== flt) canvas.style.filter = flt;
    if (fx === 'none') return;
    g.save(); g.fillStyle = g.strokeStyle = col;
    for (let i = 0; i < (fx === 'rings' ? 3 : 18); i++) {
      if (fx === 'rings') { g.globalAlpha = 0.5 - i * 0.12; g.lineWidth = 3; g.beginPath(); g.ellipse(280, 280, 262, 90 + i * 45, t * (0.6 + i * 0.3), 0, 5); g.stroke(); }
      else { const an = t * (0.4 + (i % 3) * 0.25) + i * 0.35 * Math.PI, rr = 235 + 25 * Math.sin(t * 2 + i); g.globalAlpha = 0.35 + 0.5 * Math.abs(Math.sin(t + i)); g.beginPath(); g.arc(280 + rr * Math.cos(an), 280 + rr * Math.sin(an), 4 + (i % 3) * 2, 0, 7); g.fill(); }
    }
    g.restore();
  }
  function frame(now) {
    const t = (now - t0) / 1000;
    const st = S.state;
    // целевая «энергия»: громкость голоса, пульс ответа, спокойное дыхание
    let target = 0.08 + 0.05 * Math.sin(t * 1.6);
    if (st === 'listening' || st === 'hearing') target = Math.max(target, S.level * 1.2);
    if (st === 'speaking') { S.pulse *= 0.92; target = 0.22 + 0.2 * Math.sin(t * 7) * Math.sin(t * 2.3) + S.pulse * 0.35; }
    if (st === 'thinking' || st === 'transcribing') target = 0.16 + 0.05 * Math.sin(t * 3);
    if (reduced) target *= 0.4;
    S.energy += (target - S.energy) * (target > S.energy ? 0.35 : 0.1);
    const pal = PALETTE[st] || PALETTE.idle;
    colorA = mix(colorA, hex(pal[0]), 0.06); colorB = mix(colorB, hex(pal[1]), 0.06);
    const e = Math.max(0, S.energy);
    if (visiCtrl && !$('visiRing').hidden) {
      const ring = $('visiRing');
      ring.style.setProperty('--lvl', Math.min(1, e * 1.8).toFixed(3));
      const sz = ((S.settings && S.settings.live && S.settings.live.orbSize) || 124) + 'px';
      if (ring.style.width !== sz) ring.style.width = ring.style.height = sz;
      if (st === 'speaking') visiCtrl.voice(Math.min(1, Math.max(0.15, e * 2.1)));
      else if (st === 'hearing') visiCtrl.voice(Math.min(1, S.level));
      else visiCtrl.voice(null);
      requestAnimationFrame(frame);
      return;
    }
    const R = 112 * (1 + e * 0.55);

    g.clearRect(0, 0, W, W);
    // свечение
    const glow = g.createRadialGradient(C, C, R * 0.4, C, C, R * 2.1);
    glow.addColorStop(0, rgba(colorA, 0.38 + e * 0.5)); glow.addColorStop(1, rgba(colorA, 0));
    g.fillStyle = glow; g.fillRect(0, 0, W, W);
    // кольца от голоса
    if (!reduced && (st === 'hearing' || st === 'speaking') && S.rings.length < 4 && (now % 260) < 17) S.rings.push({ r: R, a: 0.5 });
    S.rings = S.rings.filter((r) => r.a > 0.02);
    for (const r of S.rings) { r.r += 3.2; r.a *= 0.94; g.strokeStyle = rgba(colorB, r.a); g.lineWidth = 3; g.beginPath(); g.arc(C, C, r.r, 0, 6.2832); g.stroke(); }
    // тело шара: «живой» контур
    const amp = 0.025 + e * 0.22, N = 96;
    g.beginPath();
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * 6.2832;
      const r = R * (1 + amp * (Math.sin(a * 3 + t * 1.7) * 0.55 + Math.sin(a * 5 - t * 2.3) * 0.3 + Math.sin(a * 2 + t * 0.9) * 0.4));
      const x = C + Math.cos(a) * r, y = C + Math.sin(a) * r;
      i ? g.lineTo(x, y) : g.moveTo(x, y);
    }
    g.closePath();
    const body = g.createRadialGradient(C - R * 0.3, C - R * 0.35, R * 0.1, C, C, R * 1.15);
    body.addColorStop(0, rgba(mix(colorA, [255, 255, 255], 0.45), 0.98)); body.addColorStop(0.55, rgba(colorA, 0.95)); body.addColorStop(1, rgba(colorB, 0.9));
    g.fillStyle = body; g.fill();
    // блик
    const hl = g.createRadialGradient(C - R * 0.35, C - R * 0.45, 2, C - R * 0.35, C - R * 0.45, R * 0.6);
    hl.addColorStop(0, 'rgba(255,255,255,.35)'); hl.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = hl; g.fill();
    // «думаю»: вращающиеся дуги
    if (st === 'thinking' || st === 'transcribing') {
      g.lineWidth = 5; g.lineCap = 'round';
      for (let k = 0; k < 3; k++) {
        const a0 = t * 2.2 + k * 2.0944;
        g.strokeStyle = rgba(mix(colorA, [255, 255, 255], 0.4), 0.85 - k * 0.2);
        g.beginPath(); g.arc(C, C, R * 1.32, a0, a0 + 0.9); g.stroke();
      }
    }
    orbExtras(now);
    requestAnimationFrame(frame);
  }

  // ---------- запуск и управление ----------
  async function start() {
    if (S.started) return;
    S.started = true;
    const info = await api.voiceInfo();
    if (!info.ok) { S.started = false; setState('error', 'Нужен ключ Groq или OpenAI'); hint('Нажмите здесь, чтобы открыть настройки голоса'); $('hint').onclick = $('stateText').onclick = () => api.liveExpand(); fit(); return; }
    $('hint').onclick = $('stateText').onclick = null;
    $('shell').dataset.ready = '1';
    await beginListening();
  }
  async function ensureChat() {
    let id = null; try { id = localStorage.getItem('orbitLiveChat'); } catch { /* нет */ }
    let chat = id ? await api.getChat(id) : null;
    if (!chat) { chat = await api.newChat(); try { localStorage.setItem('orbitLiveChat', chat.id); } catch { /* нет */ } }
    S.chatId = chat.id;
  }
  function applyAccent() {
    const a = ACCENTS[(S.settings && S.settings.accent) || 'violet'] || ACCENTS.violet;
    document.documentElement.style.setProperty('--accent', a[0]); document.documentElement.style.setProperty('--accent2', a[1]);
    PALETTE.idle = [a[0], '#3d5fd0']; PALETTE.listening = [a[0], '#4c8dff'];
  }

  async function init() {
    $('brandIcon').innerHTML = svg(ICON.star, 14); $('pinBtn').innerHTML = svg(ICON.pin, 15); $('expandBtn').innerHTML = svg(ICON.expand, 15);
    $('closeBtn').innerHTML = svg(ICON.x, 18); $('muteBtn').innerHTML = svg(ICON.mic, 20); $('subsBtn').innerHTML = svg(ICON.cc, 20); $('stopBtn').innerHTML = svg(ICON.stop, 18);
    const st = await api.getState(); S.settings = st.settings; applyAccent(); syncVisiMode();
    await ensureChat();
    api.onAgentEvent(onAgent);
    setInterval(vadTick, 40);
    requestAnimationFrame(frame);

    $('orb').tabIndex = 0;
    const applySubs = (on) => { $('shell').classList.toggle('subs', !!on); fit(); };
    applySubs(S.settings.live && S.settings.live.subtitles);
    if (api.onLiveSubtitles) api.onLiveSubtitles(applySubs);
    if (api.onLiveSettings) api.onLiveSettings((l) => {
      if (l && l.avatar) { S.settings.avatar = { ...(S.settings.avatar || {}), ...l.avatar }; }
      const rest = { ...(l || {}) }; delete rest.avatar;
      S.settings.live = { ...(S.settings.live || {}), ...rest };
      syncVisiMode();
    });
    // «Удерживай и говори»: пока окно в фокусе, пробел включает микрофон, отпускание сразу отправляет фразу
    document.addEventListener('keydown', (e) => { if (e.code === 'Space' && !e.repeat && S.started) { e.preventDefault(); if (S.muted) { S.ptt = true; toggleMute(); } } });
    document.addEventListener('keyup', (e) => { if (e.code === 'Space' && S.ptt) { S.ptt = false; if (S.state === 'hearing') endUtterance(); } });
    if (api.onLiveCmd) api.onLiveCmd((c) => { if (c === 'mute') toggleMute(); else if (c === 'stop') haltAll(); });
    $('subsBtn').onclick = () => { const on = !$('shell').classList.contains('subs'); applySubs(on); if (api.liveSubs) api.liveSubs(on); };
    // удержание без движения = остановить всё; перетаскивание = двигать шарик; правая кнопка = меню
    const bindTarget = (el) => {
      let press = null;
      el.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        press = { x: e.screenX, y: e.screenY, drag: false, timer: setTimeout(() => { if (press && !press.drag) { press.held = true; S.suppressClick = true; haltAll(); } }, 1200) };
        try { el.setPointerCapture(e.pointerId); } catch { /* ок */ }
      });
      el.addEventListener('pointermove', (e) => {
        if (!press) return;
        const dx = e.screenX - press.x, dy = e.screenY - press.y;
        if (!press.drag && Math.hypot(dx, dy) > 6) { press.drag = true; S.suppressClick = true; clearTimeout(press.timer); }
        if (press.drag && api.liveDrag) { api.liveDrag({ dx, dy }); press.x = e.screenX; press.y = e.screenY; }
      });
      const endPress = () => { if (press) { clearTimeout(press.timer); press = null; setTimeout(() => { S.suppressClick = false; }, 0); } };
      el.addEventListener('pointerup', endPress); el.addEventListener('pointercancel', endPress);
      el.addEventListener('click', () => {
        if (S.suppressClick) { S.suppressClick = false; return; }
        if (!S.started || S.state === 'error') { S.started = false; flashBadge(); return start(); }
        toggleMute();
      });
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.click(); } });
    };
    bindTarget($('orb'));
    if ($('visiRing')) bindTarget($('visiRing'));
    $('shell').addEventListener('contextmenu', (e) => { e.preventDefault(); if (api.liveMenu) api.liveMenu(); });
    function toggleMute() {
      S.muted = !S.muted; $('muteBtn').classList.toggle('off', S.muted); $('muteBtn').innerHTML = svg(S.muted ? ICON.micOff : ICON.mic, 20);
      beep(!S.muted);
      if (S.muted) { stopListening(); stopRecorder(); setState('idle', 'Микрофон выключен'); showBadge(true); }
      else { showBadge(false); if (S.started) beginListening(); }
    }
    $('muteBtn').onclick = toggleMute;
    $('stopBtn').onclick = () => interrupt(false);
    $('closeBtn').onclick = () => { cancelSpeech(); closeMic(); api.closeLive(); };
    $('expandBtn').onclick = () => { cancelSpeech(); closeMic(); api.liveExpand(); };
    let pinned = true; $('pinBtn').onclick = () => { pinned = !pinned; $('pinBtn').classList.toggle('on', pinned); api.livePin(pinned); };
    $('okOnce').onclick = () => decide('once'); $('okSession').onclick = () => decide('session'); $('deny').onclick = () => decide('deny');
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { cancelSpeech(); closeMic(); api.closeLive(); } });
    window.addEventListener('beforeunload', () => { cancelSpeech(); closeMic(); if (visiCtrl) { visiCtrl.destroy(); visiCtrl = null; } });
    if (TEST) window.__live = { S, start, haltAll };
    setState('idle');
    if (!TEST) start();   // сразу слушаем: окно открывают, чтобы говорить
  }
  init().catch((e) => { document.body.append(Object.assign(document.createElement('pre'), { textContent: 'Ошибка запуска: ' + (e.stack || e), style: 'color:#f88;padding:16px;white-space:pre-wrap' })); });
})();
