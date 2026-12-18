'use strict';
// Полный бэкап: настройки (с ключами провайдеров) и все чаты. Два вида файла: с паролем (AES-256-GCM) и открытый JSON.
const { encryptVault, decryptVault } = require('./cloud');

function pack(obj, passphrase) {
  if (passphrase) {
    if (String(passphrase).length < 8) throw new Error('Пароль — от 8 символов');
    return JSON.stringify({ orbitBackup: 1, encrypted: true, ...encryptVault(obj, passphrase) });
  }
  return JSON.stringify({ orbitBackup: 1, encrypted: false, data: obj }, null, 2);
}

function unpack(text, passphrase) {
  let f; try { f = JSON.parse(text); } catch { throw new Error('Это не файл бэкапа Jarvis'); }
  if (!f || f.orbitBackup !== 1) throw new Error('Это не файл бэкапа Jarvis');
  let data = f.data;
  if (f.encrypted) {
    if (!passphrase) { const e = new Error('Нужен пароль'); e.needPass = true; throw e; }
    data = decryptVault(f, passphrase);
  }
  if (!data || !data.settings || !Array.isArray(data.settings.providers)) throw new Error('В файле нет настроек Jarvis');
  return { settings: data.settings, chats: Array.isArray(data.chats) ? data.chats.filter((c) => c && c.id && Array.isArray(c.history)) : [] };
}
module.exports = { pack, unpack };
