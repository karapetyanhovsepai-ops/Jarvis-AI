// Тема, переключатель интерфейса и живой персонаж на главном экране / в Live (настройки: «Интерфейс → Аватар»)
(() => {
  const ui = localStorage.getItem('ui'), classic = ui === 'classic';
  document.documentElement.dataset.ui = ui === 'liquid' ? 'liquid' : 'gemini';
  const lq = document.getElementById('liquidCss'); if (lq) lq.disabled = ui !== 'liquid';
  document.getElementById('glassCss').disabled = classic;
  addEventListener('storage', (e) => { if (e.key === 'ui') location.reload(); });
  const bottom = document.querySelector('.side .bottom');
  if (bottom) {
    const b = document.createElement('button'); b.className = 'item nav ui-toggle';
    b.textContent = classic ? 'Включить новый стиль' : 'Старый интерфейс (для слабого ПК)';
    b.onclick = () => { localStorage.setItem('ui', classic ? 'gemini' : 'classic'); location.reload(); };
    bottom.prepend(b);
  }
  if (classic) return;
  const root = document.documentElement;   // акцент темы, пока пользователь не выбрал свой цвет
  const fix = () => {
    const v = root.style.getPropertyValue('--accent').trim().toLowerCase();
    if (v === '' || v === '#8b5cf6' || v === '#8c6cf5') { root.style.setProperty('--accent', 'var(--theme-accent)'); root.style.setProperty('--accent2', 'var(--theme-accent)'); }
  };
  new MutationObserver(fix).observe(root, { attributes: true, attributeFilter: ['style'] }); fix();

  const orb = document.getElementById('orb'), host = orb ? orb.parentElement : document.querySelector('.welcome');
  if (!host || !window.VisiUI) return;
  const c = document.createElement('canvas'); c.className = 'visi' + (orb ? ' live' : '');
  orb ? host.appendChild(c) : host.prepend(c);
  let ctrl = null;
  const st = document.getElementById('stateText');
  const sync = () => {
    if (!ctrl) return; const s = st && st.dataset.state;
    ctrl.setActivity(s === 'listening' || s === 'hearing' ? 'listening' : s === 'thinking' || s === 'transcribing' ? 'thinking' : s === 'speaking' ? 'speaking' : (!st && document.querySelector('.face.busy, .desk.busy')) ? 'working' : 'idle');
  };
  const draw = () => {
    if (ctrl) { ctrl.destroy(); ctrl = null; }
    const cfg = window.AvatarCfg.get(), show = cfg.enabled && VisiUI.hasWebGL() && (orb ? cfg.liveMode !== 'orb' : cfg.showInWelcome);
    c.hidden = !show; c.dataset.circle = cfg.liveCircleStyle; document.body.classList.toggle('has-visi', show);
    if (!show) return;
    ctrl = VisiUI.createAvatarController(c, cfg, { framing: orb ? cfg.liveFraming : 'bust' });
    if (!ctrl) { c.hidden = true; document.body.classList.remove('has-visi'); return; }
    sync();
  };
  if (st) new MutationObserver(sync).observe(st, { attributes: true });
  if (orb) new ResizeObserver(() => { c.style.width = c.style.height = orb.offsetWidth + 'px'; }).observe(orb);
  if (!st) setInterval(sync, 1500);
  addEventListener('avatarcfg', draw);
  let wasAltron = root.classList.contains('altron');   // перерисовать только при смене Altron (цвет по теме)
  new MutationObserver(() => { const now = root.classList.contains('altron'); if (now !== wasAltron) { wasAltron = now; draw(); } }).observe(root, { attributes: true, attributeFilter: ['class'] });
  draw();
})();
