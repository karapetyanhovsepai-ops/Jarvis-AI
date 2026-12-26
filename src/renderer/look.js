// Настройки → «Тема»: Jarvis, Liquid Glass или старый интерфейс (персонаж настраивается в разделе «Интерфейс»)
(() => {
  const head = document.getElementById('settingsNav'); if (!head) return;
  const el = (t, p) => Object.assign(document.createElement(t), p);
  const THEMES = [['gemini', 'Jarvis'], ['liquid', 'Liquid Glass'], ['classic', 'Старый (для слабого ПК)']];
  const cur = () => localStorage.getItem('ui') || 'gemini';
  const btn = el('button', { className: 'item nav look-open', textContent: 'Тема оформления' });
  const dlg = el('dialog', { className: 'hist look' });
  head.append(btn); document.body.append(dlg);
  btn.onclick = () => {
    const th = el('div', { className: 'look-themes' });
    THEMES.forEach(([id, name]) => { const c = el('button', { className: 'btn sm' + (cur() === id ? ' on' : ''), textContent: name }); c.onclick = () => { localStorage.setItem('ui', id); location.reload(); }; th.append(c); });
    dlg.replaceChildren(el('h2', { textContent: 'Тема оформления' }), th, el('button', { className: 'btn sm', textContent: 'Закрыть', onclick: () => dlg.close() })); dlg.showModal();
  };
  if (!location.hash.startsWith('#settings')) {
    const x = document.getElementById('closeSettings');
    const pop = el('button', { className: 'btn sm pop-out', textContent: 'Вынести в окно', title: 'Открыть настройки отдельным окном, чтобы видеть чат' });
    pop.onclick = () => { const tab = document.querySelector('#settingsNav .tab.active'); window.api.openSettingsWindow({ tab: tab && tab.dataset.tab }); document.getElementById('settings').hidden = true; };
    if (x) x.before(pop);
  }
})();
