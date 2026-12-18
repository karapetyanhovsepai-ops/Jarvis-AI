'use strict';
// «Курсоры агентов» на экране: у каждого агента свой цветной курсор с именем, виден клик, «взгляд» (рамка по краям экрана), ввод текста.
// Окна маленькие, сквозные для мыши и не берут фокус; рамка взгляда — четыре тонкие непрозрачные полоски (прозрачность не нужна).
const COLORS = ['#8b5cf6', '#22d3ee', '#f472b6', '#f59e0b', '#34d399', '#60a5fa'];
const page = (color, name, solid) => 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;background:${solid ? color : 'transparent'};overflow:hidden;font:600 12px "Segoe UI",sans-serif;user-select:none}
#c{position:absolute;left:0;top:0;filter:drop-shadow(0 2px 4px rgba(0,0,0,.5))}
#t{position:absolute;left:20px;top:18px;background:${color};color:#fff;padding:3px 9px;border-radius:9px;white-space:nowrap;max-width:150px;overflow:hidden;text-overflow:ellipsis}
#r{position:absolute;left:1px;top:1px;width:8px;height:8px;margin:-4px 0 0 -4px;border:2px solid ${color};border-radius:50%;opacity:0}
@keyframes rp{0%{opacity:.95;transform:scale(1)}100%{opacity:0;transform:scale(5)}}.go{animation:rp .55s ease-out}
</style><svg id="c" width="22" height="26" viewBox="0 0 22 26"><path d="M2 1l16 13h-7l4 9-3 1-4-9-6 5z" fill="${color}" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>
<div id="r"></div><div id="t">${String(name).replace(/[<>&]/g, '')}</div>
<script>window.ripple=()=>{const r=document.getElementById('r');r.className='';void r.offsetWidth;r.className='go'};window.label=(s)=>{document.getElementById('t').textContent=s}</script>`);

function createOverlay({ BrowserWindow, screen, enabled = () => true, solid = false, nameOf = () => 'Jarvis' }) {
  const cur = new Map(); let idx = 0, frame = [];
  const disp = () => screen.getPrimaryDisplay();
  const toDip = (x, y) => { const d = disp(), sf = d.scaleFactor || 1; return { x: Math.round(d.bounds.x + x / sf), y: Math.round(d.bounds.y + y / sf) }; };
  function make(chatId) {
    const color = COLORS[idx++ % COLORS.length], name = nameOf(chatId);
    const win = new BrowserWindow({ width: 190, height: 48, x: -400, y: -400, frame: false, transparent: !solid, backgroundColor: solid ? color : '#00000000', hasShadow: false, resizable: false, focusable: false, skipTaskbar: true, show: false, alwaysOnTop: true, webPreferences: { sandbox: true } });
    win.setIgnoreMouseEvents(true); win.setAlwaysOnTop(true, 'screen-saver'); win.loadURL(page(color, name, solid));
    const c = { win, color, name, x: -400, y: -400, hide: null, anim: null }; cur.set(chatId, c); return c;
  }
  function moveTo(c, X, Y) {
    clearInterval(c.anim); const x0 = c.x, y0 = c.y, startIn = x0 < -300, steps = startIn ? 1 : 14; let k = 0;
    const tick = () => { k++; const t = k / steps, e = t * (2 - t); c.x = Math.round(x0 + (X - x0) * e); c.y = Math.round(y0 + (Y - y0) * e); try { c.win.setPosition(c.x, c.y); } catch { /* окно закрыто */ } if (k >= steps) clearInterval(c.anim); };
    c.anim = setInterval(tick, 18); tick();
  }
  const keep = (id, c) => { clearTimeout(c.hide); c.hide = setTimeout(() => { clearInterval(c.anim); try { c.win.destroy(); } catch { /* ок */ } cur.delete(id); }, 7000); };
  const js = (c, code) => { try { c.win.webContents.executeJavaScript(code).catch(() => {}); } catch { /* ок */ } };
  function cursorAt(id, X, Y, { click = false, label = '' } = {}) {
    let c = cur.get(id) || (cur.size < 6 ? make(id) : null); if (!c) return;
    const p = toDip(X, Y); try { if (!c.win.isVisible()) c.win.showInactive(); } catch { /* ок */ }
    moveTo(c, p.x - 2, p.y - 2); if (label) js(c, `label(${JSON.stringify(label.slice(0, 40))})`); else js(c, `label(${JSON.stringify(c.name)})`);
    if (click) setTimeout(() => js(c, 'ripple()'), 300); keep(id, c);
  }
  function lookFrame(color = '#22d3ee', ms = 1000) {                                // рамка «взгляда» по краям экрана
    for (const w of frame) { try { w.destroy(); } catch { /* ок */ } } frame = [];
    const b = disp().bounds, t = 6, mk = (x, y, w, h) => { const win = new BrowserWindow({ x, y, width: w, height: h, frame: false, focusable: false, skipTaskbar: true, show: false, alwaysOnTop: true, resizable: false, hasShadow: false, backgroundColor: color, webPreferences: { sandbox: true } }); win.setIgnoreMouseEvents(true); win.setAlwaysOnTop(true, 'screen-saver'); win.showInactive(); return win; };
    frame = [mk(b.x, b.y, b.width, t), mk(b.x, b.y + b.height - t, b.width, t), mk(b.x, b.y, t, b.height), mk(b.x + b.width - t, b.y, t, b.height)];
    setTimeout(() => { for (const w of frame) { try { w.destroy(); } catch { /* ок */ } } frame = []; }, ms);
  }
  return {
    act(ev) {
      if (!enabled()) return;
      try {
        const id = ev.chatId || 'main', c = cur.get(id);
        if (ev.kind === 'look') { lookFrame((c && c.color) || COLORS[idx % COLORS.length]); return; }
        if (ev.kind === 'click') cursorAt(id, ev.x, ev.y, { click: true, label: ev.double ? 'двойной клик' : ev.right ? 'правый клик' : '' });
        else if (ev.kind === 'move') cursorAt(id, ev.x, ev.y);
        else if (ev.kind === 'ui' && ev.rect) cursorAt(id, ev.rect.x + ev.rect.w / 2, ev.rect.y + ev.rect.h / 2, { click: true, label: String(ev.name || '').slice(0, 28) });
        else if (ev.kind === 'type') { const cc = cur.get(id); if (cc) { js(cc, `label(${JSON.stringify('печатает…')})`); keep(id, cc); } }
      } catch { /* оверлей не должен ломать работу агента */ }
    },
    clear() { for (const [id, c] of cur) { clearInterval(c.anim); clearTimeout(c.hide); try { c.win.destroy(); } catch { /* ок */ } cur.delete(id); } for (const w of frame) { try { w.destroy(); } catch { /* ок */ } } frame = []; }
  };
}
module.exports = { createOverlay };
