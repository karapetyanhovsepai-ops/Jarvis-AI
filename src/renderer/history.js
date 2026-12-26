// История изменений приложения, открывается из настроек
(() => {
  const head = document.getElementById('settingsNav');
  if (!head || !window.api.appHistory) return;
  const el = (tag, props) => Object.assign(document.createElement(tag), props);
  const open = el('button', { className: 'item nav hist-open', textContent: 'История изменений' });
  const dlg = el('dialog', { className: 'hist' }), list = el('div', { className: 'hist-list' });
  const close = el('button', { className: 'btn sm', textContent: 'Закрыть', onclick: () => dlg.close() });
  dlg.append(el('h2', { textContent: 'История изменений' }), list, close);
  document.body.append(dlg);
  head.append(open);
  open.onclick = async () => {
    const items = await window.api.appHistory();
    list.replaceChildren(...items.map((h) => {
      const row = el('div', { className: 'hist-row' }), text = el('div');
      text.append(el('b', { textContent: h.file }), el('small', { textContent: new Date(h.time).toLocaleString('ru-RU') + (h.created ? ', новый файл' : '') }));
      const btn = el('button', { className: 'btn sm', textContent: 'Откатить досюда' });
      btn.onclick = () => {   // второе нажатие подтверждает
        if (btn.dataset.sure) return window.api.appUndoTo(h.id);
        btn.dataset.sure = 1; btn.textContent = 'Точно откатить?'; btn.classList.add('danger');
      };
      row.append(text, btn); return row;
    }));
    if (!items.length) list.textContent = 'Изменений пока нет. Они появятся, когда агент что-то поменяет в приложении.';
    dlg.showModal();
  };
})();
