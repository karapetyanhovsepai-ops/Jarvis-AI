// Комнаты агентов: в каждой комнате свои агенты-человечки (голова + тело из visi), у каждого свой стол
(() => {
  const A = () => window.__app, V = () => window.VisiCore;
  const RU0 = { small: 'Маленькая', capsule: 'Капсула', big: 'Большая', block: 'Блок', pebble: 'Галька', drop: 'Капля', dome: 'Купол', loaf: 'Батон',
    mountain: 'Гора', column: 'Колонна', square: 'Квадрат', longneck: 'Длинная шея', slight: 'Лёгкое', shrug: 'Пожатие плеч', taper: 'Конус' };
  const RU = new Proxy({}, { get: (_, k) => (window.VisiUI && (window.VisiUI.HEADS_META[k] || window.VisiUI.BODIES_META[k])) || RU0[k] });
  const load = () => { try { const d = JSON.parse(localStorage.getItem('rooms') || '{}'); return { rooms: d.rooms || [], map: d.map || {}, look: d.look || {}, cur: d.cur || '' }; } catch { return { rooms: [], map: {}, look: {}, cur: '' }; } };
  let D = load(); const save = () => localStorage.setItem('rooms', JSON.stringify(D));
  const hash = (id) => { let n = 0; for (const ch of String(id)) n = (n * 31 + ch.charCodeAt(0)) >>> 0; return n; };
  const lookOf = (id) => {
    const l = D.look[id] || {}, n = hash(id), v = V();
    return { head: l.head || v.HEAD_NAMES[n % v.HEAD_NAMES.length], body: l.body || v.BODY_NAMES[(n >>> 5) % v.BODY_NAMES.length], hue: l.hue === undefined ? null : l.hue, tint: l.hue === undefined || l.hue === null ? window.AvatarCfg.get().tint : window.AvatarCfg.hslHex(l.hue) };
  };
  const roomOf = (id) => (D.map[id] && D.rooms.some((r) => r.id === D.map[id])) ? D.map[id] : '_def';
  const classic = () => localStorage.getItem('ui') === 'classic' || !(window.AvatarCfg && window.AvatarCfg.get().enabled);

  // ---- персонаж на холсте ----
  const pool = [], crewPool = [], vis = new Map();
  const kill = (arr) => arr.splice(0).forEach((x) => { try { x.m.destroy(); } catch {} });
  function mountLook(cv, look, framing, into) {
    if (!V() || classic()) return null;
    try {
      const visi = V().createVisi({ head: look.head, body: look.body, followPointer: false, colours: { tint: look.tint || window.AvatarCfg.get().tint } });
      try { visi.setRestingMood(window.AvatarCfg.get().restingMood); } catch {}   // как у главного аватара, иначе цвета блёклые
      const x = { visi, m: V().mount(cv, visi, { framing, followPointer: false }) };
      if (into) into.push(x); return x;
    } catch { return null; }
  }
  let prev = null;
  function lookField() {   // выбор внешнего вида при создании агента (можно не выбирать)
    pending = { head: '', body: '', hue: null };
    if (!V()) return null;
    const h = A().h, cv = h('canvas', { class: 'look-prev' });
    const mk = (names, key) => { const s = h('select', { class: 'ctl' }, h('option', { value: '' }, 'Авто'), ...names.map((n) => h('option', { value: n }, RU[n] || n))); s.onchange = () => { pending[key] = s.value; redraw(); }; return s; };
    const hs = mk(V().HEAD_NAMES, 'head'), bs = mk(V().BODY_NAMES, 'body');
    const hue = h('select', { class: 'ctl' }, ...[[null, 'Цвет: по теме'], [0, 'Красный'], [28, 'Оранжевый'], [55, 'Жёлтый'], [130, 'Зелёный'], [180, 'Бирюзовый'], [220, 'Синий'], [270, 'Фиолетовый'], [320, 'Розовый']].map(([v, n]) => h('option', { value: v === null ? '' : v }, n)));
    hue.onchange = () => { pending.hue = hue.value === '' ? null : +hue.value; redraw(); };
    const redraw = () => { if (prev) { try { prev.m.destroy(); } catch {} } prev = mountLook(cv, { head: pending.head || V().HEAD_NAMES[0], body: pending.body || V().BODY_NAMES[0], tint: pending.hue === null ? '' : window.AvatarCfg.hslHex(pending.hue) }, 'bust'); };
    const rnd = () => { const r = (a) => a[Math.floor(Math.random() * a.length)]; pending.head = r(V().HEAD_NAMES); pending.body = r(V().BODY_NAMES); hs.value = pending.head; bs.value = pending.body; redraw(); };
    setTimeout(redraw, 60);
    return h('div', { class: 'field' }, h('label', {}, 'Как выглядит (можно не выбирать)'), h('div', { class: 'look-row' }, cv, h('div', { class: 'look-sel' }, hs, bs, hue, h('button', { class: 'btn sm', type: 'button', onclick: rnd }, 'Случайный'))));
  }
  let pending = null;
  function afterCreate(id, roomId) {
    if (roomId && roomId !== '_def') D.map[id] = roomId;
    if (pending && (pending.head || pending.body || pending.hue !== null)) { const l = lookOf(id); D.look[id] = { head: pending.head || l.head, body: pending.body || l.body, hue: pending.hue }; }
    pending = null; save();
  }

  // ---- мелкие диалоги ----
  const ask = (title, value = '') => new Promise((res) => {
    const h = A().h, inp = h('input', { class: 'ctl', value, placeholder: 'Название комнаты' });
    const done = (v) => { ov.remove(); res(v); }, ov = h('div', { class: 'overlay', onmousedown: (e) => { if (e.target === ov) done(null); } });
    inp.onkeydown = (e) => { if (e.key === 'Enter') done(inp.value.trim() || null); };
    ov.append(h('div', { class: 'dlg' }, h('h3', {}, title), h('div', { class: 'field' }, inp), h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => done(null) }, 'Отмена'), h('button', { class: 'btn primary', onclick: () => done(inp.value.trim() || null) }, 'Готово'))));
    document.body.append(ov); inp.focus(); inp.select();
  });
  async function newRoom() {
    const name = await ask('Новая комната'); if (!name) return;
    const id = 'r' + Date.now().toString(36); D.rooms.push({ id, name }); D.cur = id; save(); render();
  }

  // ---- экран «Комнаты» ----
  function renderList(box, agents) {
    const a = A(), h = a.h, rooms = [...D.rooms];
    if (agents.some((c) => roomOf(c.id) === '_def')) rooms.push({ id: '_def', name: 'Общая (без комнаты)' });
    const key = rooms.map((r) => r.id + r.name + agents.filter((c) => roomOf(c.id) === r.id).map((c) => c.id + a.S.runs.has(c.id)).join()).join('|');
    if (box.dataset.mode === 'list' && box.dataset.key === key) return;
    kill(pool); vis.clear(); a.AG.built = null; box.dataset.mode = 'list'; box.dataset.key = key;
    const head = h('div', { class: 'rm-head' }, h('div', {}, h('h2', {}, 'Комнаты'), h('div', { class: 'd' }, 'В каждой комнате свои агенты. Зайдите, добавьте человечков и дайте им роли.')), h('button', { class: 'btn primary', onclick: newRoom }, '＋ Новая комната'));
    let body;
    if (!rooms.length) body = h('div', { class: 'rm-empty' }, h('div', { class: 'big' }, 'Комнат пока нет'), h('p', {}, 'Создайте комнату, зайдите в неё и добавьте агентов. Роль и внешний вид можно не выбирать.'), h('button', { class: 'btn primary', onclick: newRoom }, 'Создать комнату'));
    else {
      body = h('div', { class: 'rm-grid' });
      rooms.forEach((r) => {
        const ag = agents.filter((c) => roomOf(c.id) === r.id), run = ag.filter((c) => a.S.runs.has(c.id)).length;
        body.append(h('button', { class: 'rm-card', onclick: () => { D.cur = r.id; a.AG.sel = ''; save(); render(); } },
          h('div', { class: 'dots' }, ...ag.slice(0, 5).map((c) => h('i', { class: run && a.S.runs.has(c.id) ? 'on' : '', title: c.agent.name }, String(c.agent.name || '?').slice(0, 1).toUpperCase()))),
          h('b', {}, r.name), h('span', { class: 'd' }, `Агентов: ${ag.length}` + (run ? ` · работают: ${run}` : ''))));
      });
    }
    box.replaceChildren(h('div', { class: 'rm' }, head, body));
  }

  // ---- одна комната ----
  function desk(c) {
    const a = A(), h = a.h, cv = h('canvas', { class: 'rm-cv' }), look = lookOf(c.id);
    const x = mountLook(cv, look, 'bust', pool); if (x) vis.set(c.id, x);
    const who = h('div', { class: 'who' }, x ? cv : h('div', { class: 'rm-ph' }, String(c.agent.name || '?').slice(0, 1).toUpperCase()));
    const el = h('button', { class: 'desk', onclick: () => { a.AG.sel = c.id; render(); } }, who,
      h('div', { class: 'laptop' }, h('div', { class: 'screen' }, h('i'), h('i'), h('i'), h('i'))),
      h('div', { class: 'tag' }, h('b', {}, c.agent.name + (c.agent.main ? ' ★' : '')), h('small', { class: 'role' }, c.agent.role || ''), h('small', { class: 'st' }, '')));
    el.dataset.id = c.id; return el;
  }
  function updateDesks(box) {
    const a = A(), paused = a.paused();
    box.querySelectorAll('.desk').forEach((el) => {
      const id = el.dataset.id, run = a.S.runs.has(id), wait = !run && !!paused[id];
      el.classList.toggle('busy', run); el.classList.toggle('wait', wait); el.classList.toggle('on', a.AG.sel === id);
      el.querySelector('.st').textContent = run ? (a.S.agentStatus[id] || 'Пишет…') : wait ? 'На паузе' : 'Готов';
      const v = vis.get(id); if (!v) return;
      const st = run ? 'think' : wait ? 'wait' : 'idle'; if (v.st === st) return; v.st = st;
      try { if (st === 'think') v.visi.think(); else if (st === 'wait') v.visi.feel('unsure', { hold: 600 }); else v.visi.idle(); } catch {}
    });
  }
  function renderRoom(box, room, agents) {
    const a = A(), h = a.h, mine = agents.filter((c) => c.agent.main || roomOf(c.id) === room.id);
    const key = room.id + room.name + '|' + mine.map((c) => c.id + c.agent.name + (c.agent.role || '') + JSON.stringify(D.look[c.id] || '') + (c.agent.main ? 1 : 0)).join(',');
    if (box.dataset.mode !== 'room' || box.dataset.key !== key) {
      kill(pool); vis.clear(); a.AG.built = null; box.dataset.mode = 'room'; box.dataset.key = key;
      const rename = async () => { const n = await ask('Название комнаты', room.name); if (n) { room.name = n; save(); render(); } };
      const del = () => { if (!confirm(`Удалить комнату «${room.name}»? Агенты останутся, но окажутся в «Общей».`)) return; D.rooms = D.rooms.filter((r) => r.id !== room.id); D.cur = ''; save(); render(); };
      const top = h('div', { class: 'rm-top' }, h('button', { class: 'btn sm', onclick: () => { D.cur = ''; save(); render(); } }, '← Комнаты'), h('h2', {}, room.name),
        h('button', { class: 'btn sm primary', onclick: () => a.openAgentDialog(room.id) }, '＋ Агент'),
        h('button', { class: 'btn sm', onclick: () => { a.AG.sel = ''; render(); } }, '★ Главная задача'),
        room.id !== '_def' ? h('button', { class: 'btn sm', onclick: rename }, 'Переименовать') : null,
        room.id !== '_def' ? h('button', { class: 'btn sm danger', onclick: del }, 'Удалить') : null);
      const scene = h('div', { class: 'rm-scene' });
      mine.forEach((c) => scene.append(desk(c)));
      if (!mine.length) scene.append(h('div', { class: 'rm-empty small' }, 'В комнате пока никого. Нажмите «＋ Агент», чтобы посадить первого человечка.'));
      box.replaceChildren(h('div', { class: 'rm' }, top, scene, h('div', { class: 'ag-detail' })));
    }
    if (a.AG.sel && !mine.some((c) => c.id === a.AG.sel)) a.AG.sel = '';
    updateDesks(box); a.renderAgDetail();
  }
  function render() {
    const a = A(), box = a.$('agentsView'), agents = a.agList();
    const room = D.cur === '_def' ? { id: '_def', name: 'Общая (без комнаты)' } : D.rooms.find((r) => r.id === D.cur);
    if (!room) { D.cur = ''; return renderList(box, agents); }
    renderRoom(box, room, agents);
  }

  // ---- агенты на главном экране ----
  setInterval(() => {
    const a = A(); if (!a) return;
    const w = a.$('welcome'); if (!w || w.hidden) return;
    let box = w.querySelector('.crew'); if (!box) { box = a.h('div', { class: 'crew' }); w.append(box); }
    const all = a.agList().slice(0, 6), key = all.map((c) => c.id + c.agent.name + a.S.runs.has(c.id) + JSON.stringify(D.look[c.id] || '')).join();
    if (box.dataset.key === key) return;
    box.dataset.key = key; kill(crewPool);
    box.replaceChildren(...all.map((c) => {
      const lk = lookOf(c.id), cv = a.h('canvas', { class: 'crew-cv' }), x = mountLook(cv, lk, 'face', crewPool);
      if (x && a.S.runs.has(c.id)) { try { x.visi.think(); } catch {} }
      return a.h('button', { onclick: () => { D.cur = roomOf(c.id); a.AG.sel = c.id; save(); a.$('tabAgents').click(); } }, x ? cv : a.h('div', { class: 'rm-ph' }, String(c.agent.name || '?').slice(0, 1).toUpperCase()), c.agent.name);
    }));
  }, 1500);

  window.Rooms = { render, lookField, afterCreate, RU };
})();
