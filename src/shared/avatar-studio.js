// Раздел настроек «Аватар»: по образцу студии Antigravity, плюс выбор цвета
(() => {
  const AV = { preview: null };
  const COLORS = [[null, 'По теме'], [0, 'Красный'], [28, 'Оранжевый'], [55, 'Жёлтый'], [130, 'Зелёный'], [180, 'Бирюзовый'], [220, 'Синий'], [270, 'Фиолетовый'], [320, 'Розовый']];
  const swatchColor = (hue) => hue === null ? 'conic-gradient(#e5232f,#f5b400,#2ea043,#0b57d0,#9b59d6,#e5232f)' : `hsl(${hue} 70% 55%)`;
  function build({ h, row, sSwitch, seg, rerender }) {
    const C = window.AvatarCfg, UI = window.VisiUI, V = window.VisiCore;
    if (!C || !UI || !V) return null;
    const av = C.get(), set = (p) => { C.set(p); rerender(); };
    const setNow = (p) => C.set(p);
    const pCv = h('canvas', { class: 'av-prev-cv', width: 240, height: 240 }), pCircle = h('canvas', { class: 'av-prev-circle-cv', width: 120, height: 120 });
    const meta = UI.FIGURES_META[av.figure] || { name: av.figure, desc: '' };
    const prevBox = h('div', { class: 'av-studio-top' },
      h('div', { class: 'av-prev-card' }, pCv, h('div', { class: 'av-prev-meta' },
        h('div', { class: 't' }, meta.name + (av.head || av.body ? ' · своя комбинация' : '')), h('div', { class: 'd' }, meta.desc),
        h('div', { class: 'av-demo-btns' },
          h('button', { class: 'btn sm', onclick: () => AV.preview && AV.preview.feel('calm', { over: 0.35 }) }, 'Спокойный'),
          h('button', { class: 'btn sm', onclick: () => AV.preview && AV.preview.feel('curious', { over: 0.35 }) }, 'Любопытный'),
          h('button', { class: 'btn sm', onclick: () => AV.preview && AV.preview.feel('delighted', { over: 0.3 }) }, 'Радостный'),
          h('button', { class: 'btn sm', onclick: () => { if (!AV.preview) return; AV.preview.setActivity('working'); setTimeout(() => AV.preview && AV.preview.setActivity('idle'), 2400); } }, 'Шар (работа)'),
          h('button', { class: 'btn sm', onclick: () => AV.preview && AV.preview.greet() }, 'Привет')))),
      h('div', { class: 'av-prev-live' }, h('div', { class: 'av-circle-sample' }, pCircle), h('div', { class: 'd' }, 'Кружок для Live')));
    clearTimeout(AV.t); const pending = [];   // тяжёлое (WebGL) запускаем после паузы, чтобы настройки не подвисали
    AV.t = setTimeout(() => {
      pending.forEach((fn) => fn());
      if (!document.body.contains(pCv)) return;
      if (AV.preview) { AV.preview.destroy(); AV.preview = null; }
      AV.preview = UI.createAvatarController(pCv, av, { framing: 'bust' });
      UI.snapshot(av, { framing: av.liveFraming || 'face', size: 120, alive: () => document.body.contains(pCircle) }).then((url) => {
        if (!url || !document.body.contains(pCircle)) return;
        const im = new Image(); im.onload = () => { const x = pCircle.getContext('2d'); if (x) { x.clearRect(0, 0, 120, 120); x.drawImage(im, 0, 0, 120, 120); } }; im.src = url;
      });
    }, 400);
    const grid = h('div', { class: 'av-fig-grid' }, ...V.FIGURE_NAMES.map((f) => {
      const im = h('img', { alt: f, class: 'av-fig-img' });
      pending.push(() => UI.snapshot({ ...av, figure: f, head: '', body: '' }, { framing: 'bust', size: 96, alive: () => document.body.contains(im) }).then((u) => { if (u) im.src = u; }));
      const on = av.figure === f && !av.head && !av.body, m = UI.FIGURES_META[f] || { name: f, desc: '' };
      return h('button', { class: 'av-fig-btn' + (on ? ' on' : ''), title: m.desc, onclick: () => set({ figure: f, head: '', body: '' }) }, im, h('span', {}, m.name));
    }));
    const sel = (names, meta, cur, key, dflt) => { const s = h('select', { class: 'ctl', onchange: (e) => set({ [key]: e.target.value }) }, ...(dflt ? [h('option', { value: '' }, 'По умолчанию')] : []), ...names.map((k) => h('option', { value: k }, meta[k] || k))); s.value = cur || ''; return s; };
    const slider = (val, on) => { const out = h('span', { class: 'rv' }, Math.round(val * 100) + '%'); return h('div', { class: 'range-wrap' }, h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: val, class: 'range', oninput: (e) => { out.textContent = Math.round(+e.target.value * 100) + '%'; }, onchange: (e) => on(+e.target.value) }), out); };
    const colors = h('div', { class: 'swatches' }, ...COLORS.map(([hue, name]) => h('button', { class: 'sw' + ((av.hue === hue) ? ' on' : ''), title: name, style: 'background:' + swatchColor(hue), onclick: () => set({ hue }) })));
    const hueRange = h('div', { class: 'range-wrap' }, h('input', { type: 'range', min: 0, max: 360, step: 5, value: av.hue === null ? C.BASE_HUE : av.hue, class: 'range hue', oninput: (e) => setNow({ hue: +e.target.value }), onchange: () => rerender() }));
    return h('div', { class: 'av-studio' }, prevBox,
      row('Включить живой аватар', 'Анимированные персонажи из joshkim456/visi (MIT). Если выключить, на слабом ПК это не нагружает видеокарту.', sSwitch(av.enabled, (v) => set({ enabled: v }))),
      h('div', { class: 'sec-row stack' }, h('div', { class: 't' }, 'Выберите персонажа'), grid),
      row('Своя комбинация: голова', 'Любая из 8 голов с любым из 7 тел (56 человечков).', sel(V.HEAD_NAMES, UI.HEADS_META, av.head, 'head', true)),
      row('Своя комбинация: тело', null, sel(V.BODY_NAMES, UI.BODIES_META, av.body, 'body', true)),
      row('Цвет персонажа', 'По умолчанию цвет следует за темой (синий, фиолетовый, красный в Altron).', colors),
      row('Точный оттенок', null, hueRange),
      row('Настроение в покое', 'Эмоция, в которую аватар возвращается после ответа.', sel(V.FEELING_NAMES, UI.FEELINGS_META, av.restingMood, 'restingMood', false)),
      row('Выразительность', 'Насколько сильно эмоции двигают лицо и плечи.', slider(av.expressiveness, (v) => set({ expressiveness: v }))),
      row('Высота шипов (при работе)', null, slider(av.spikiness, (v) => set({ spikiness: v }))),
      row('Режим в Live-окне', 'Кружок с персонажем или классический шар.', seg([['visi', 'Персонаж (кружок)'], ['orb', 'Классический шар']], av.liveMode, (v) => set({ liveMode: v }))),
      row('Кадрирование в Live-кружке', null, seg([['face', 'Крупно лицо'], ['bust', 'По пояс']], av.liveFraming, (v) => set({ liveFraming: v }))),
      row('Стиль кружка Live', null, seg([['clean', 'Чистый'], ['glow', 'Свечение'], ['minimal', 'Без рамки']], av.liveCircleStyle, (v) => set({ liveCircleStyle: v }))),
      row('Следить взглядом за курсором', null, sSwitch(av.followPointer, (v) => set({ followPointer: v }))),
      row('Собираться в шар при работе инструментов', null, sSwitch(av.ballWhileWorking, (v) => set({ ballWhileWorking: v }))),
      row('Показывать на главном экране', null, sSwitch(av.showInWelcome, (v) => set({ showInWelcome: v }))));
  }
  window.AvatarStudio = { build, release: () => { if (AV.preview) { AV.preview.destroy(); AV.preview = null; } } };
})();
