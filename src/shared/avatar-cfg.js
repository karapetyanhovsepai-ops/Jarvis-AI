// Настройки аватара (localStorage, общие для всех окон) + свой цвет персонажа
(() => {
  const KEY = 'avatarCfg', BASE_HUE = 70;
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { return {}; } };
  function migrate() {   // старый выбор из версий 1.7.2–1.7.8
    if (localStorage.getItem(KEY)) return;
    const o = localStorage.getItem('avatar'); if (!o) return;
    const raw = {};
    if (o.startsWith('custom:')) { const [, head, body] = o.split(':'); raw.head = head; raw.body = body; } else if (o !== 'ball') raw.figure = o;
    localStorage.setItem(KEY, JSON.stringify(raw));
  }
  migrate();
  const hslHex = (h, s = 0.78, l = 0.55) => {
    const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l), f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return '#' + [f(0), f(8), f(4)].map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('');
  };
  const themeTint = () => document.documentElement.classList.contains('altron') ? '#ff3b3b' : localStorage.getItem('ui') === 'liquid' ? '#a56cf0' : '#3b6cff';
  const get = () => {
    const raw = read(), UI = window.VisiUI;
    const base = UI ? UI.normalizeAvatar(raw) : { enabled: false };
    if (!raw.liveCircleStyle) base.liveCircleStyle = 'clean';
    const hue = raw.hue === null || raw.hue === undefined || raw.hue === '' ? null : Math.min(360, Math.max(0, Number(raw.hue) || 0));
    return { ...base, hue, tint: hue === null ? themeTint() : hslHex(hue) };
  };
  const applyHue = () => {};
  const set = (patch) => {
    const raw = { ...read(), ...patch }; localStorage.setItem(KEY, JSON.stringify(raw));
    applyHue(); window.dispatchEvent(new Event('avatarcfg'));
  };
  window.addEventListener('storage', (e) => { if (e.key === KEY) { applyHue(); window.dispatchEvent(new Event('avatarcfg')); } });
  window.AvatarCfg = { get, set, BASE_HUE, hslHex };
  applyHue();
})();
