// Запуск с аварийным откатом: Ctrl+Alt+Z отменяет последнее изменение агента
const { app, globalShortcut, dialog } = require('electron');
const edit = require('./core/appedit');
edit.init(app.getPath('userData'));
const restart = () => { app.relaunch(); app.exit(0); };
app.whenReady().then(() => globalShortcut.register('Control+Alt+Z', () => { if (edit.undo()) restart(); }));
try { require('./main'); }
catch (e) {
  app.whenReady().then(() => {
    const f = edit.undo();
    if (f) return restart();
    dialog.showErrorBox('Jarvis не запустился', String(e.stack || e)); app.quit();
  });
}
