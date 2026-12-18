'use strict';
// Журнал ошибок приложения: %APPDATA%\Orbit\logs\orbit.log (по одной JSON-строке, ротация по размеру).
const fs = require('fs');
const path = require('path');

class Log {
  constructor(dir, maxBytes = 1_000_000) { this.dir = path.join(dir, 'logs'); this.file = path.join(this.dir, 'orbit.log'); this.maxBytes = maxBytes; }
  write(level, area, msg) {
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      try { if (fs.statSync(this.file).size > this.maxBytes) fs.renameSync(this.file, this.file + '.1'); } catch { /* файла ещё нет */ }
      fs.appendFileSync(this.file, JSON.stringify({ t: Date.now(), level, area, msg: String(msg).slice(0, 2000) }) + '\n');
    } catch { /* журнал не должен ломать приложение */ }
  }
  error(area, msg) { this.write('error', area, msg); }
  warn(area, msg) { this.write('warn', area, msg); }
  recent({ n = 50, sinceMs = 0, level } = {}) {
    try {
      const lines = fs.readFileSync(this.file, 'utf8').split('\n').filter(Boolean).slice(-2000);
      return lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((e) => e && e.t >= sinceMs && (!level || e.level === level)).slice(-n);
    } catch { return []; }
  }
}
module.exports = { Log };
