'use strict';
// Проверка ПК и подбор локальных моделей: сколько памяти нужно, влезет ли, с какой скоростью будет отвечать.
const os = require('os');
const fs = require('fs');
const { spawnSync } = require('child_process');

function gpuInfo() {
  const out = { name: '', vramGB: 0, nvidia: false };
  try {
    if (process.platform !== 'win32') return out;
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "Get-CimInstance Win32_VideoController | ForEach-Object { $_.Name + '|' + $_.AdapterRAM }"], { encoding: 'utf8', timeout: 12000, windowsHide: true });
    const line = String(r.stdout || '').split(/\r?\n/).filter(Boolean)[0] || ''; const [name, ram] = line.split('|');
    out.name = (name || '').trim(); out.vramGB = ram ? Math.max(0, +ram) / 1e9 : 0; out.nvidia = /nvidia/i.test(out.name);
  } catch { /* видеокарта не определилась */ }
  return out;
}
async function freeDiskGB(dir) { try { const s = await fs.promises.statfs(dir); return (s.bavail * s.bsize) / 1e9; } catch { return 0; } }

async function getPcInfo(modelsDir, cpu = {}) {
  const cpus = os.cpus() || [], gpu = gpuInfo();
  let dir = modelsDir; while (dir && !fs.existsSync(dir)) { const up = require('path').dirname(dir); if (up === dir) break; dir = up; }
  return { ramTotalGB: os.totalmem() / 1e9, ramFreeGB: os.freemem() / 1e9, cores: cpus.length, cpuName: (cpus[0] && cpus[0].model || '').replace(/\s+/g, ' ').trim(), ghz: cpus[0] ? cpus[0].speed / 1000 : 0, cpu, gpu, diskFreeGB: await freeDiskGB(dir) };
}

// Грубая оценка скорости: ответ ограничен скоростью чтения весов из памяти (≈ байт/с делить на размер модели)
function bandwidthGBps(pc) { const c = pc.cpu || {}; const base = c.avx2 ? 18 : c.avx ? 10 : 5; return base * Math.min(1.3, Math.max(0.7, (pc.ghz || 2.5) / 3)); }
function assessModel(m, pc) {
  const sizeGB = m.size / 1e9, needGB = +(sizeGB * 1.12 + 0.6).toFixed(1), tps = +(bandwidthGBps(pc) * 0.6 / sizeGB).toFixed(1);
  const usable = pc.ramTotalGB * 0.78;
  let level = 'good', reason = '';
  if (needGB > usable) { level = 'no'; reason = `не хватит памяти: нужно ≈${needGB} ГБ, у вас всего ${pc.ramTotalGB.toFixed(1)} ГБ`; }
  else if (pc.diskFreeGB && pc.diskFreeGB < sizeGB * 1.1) { level = 'no'; reason = `мало места на диске (свободно ${pc.diskFreeGB.toFixed(1)} ГБ)`; }
  else if (needGB > pc.ramFreeGB * 0.95) { level = 'slow'; reason = `свободной памяти сейчас ${pc.ramFreeGB.toFixed(1)} ГБ: закройте лишние программы`; }
  else if (tps < 1) { level = 'slow'; reason = 'очень медленно, неудобно для чата'; }
  else if (tps < 3) { level = 'slow'; reason = 'медленно, но работает'; }
  return { level, needGB, tps, reason, speed: tps >= 8 ? 'быстро' : tps >= 3 ? 'нормально' : tps >= 1 ? 'медленно' : 'очень медленно' };
}
// Лучшая рекомендация: самая «умная» модель, которая влезает и отвечает не медленнее ~2 слов в секунду; иначе самая лёгкая из подходящих
function recommend(catalog, pc) {
  const ok = catalog.map((m) => ({ m, a: assessModel(m, pc) })).filter((x) => x.a.level !== 'no');
  if (!ok.length) return null;
  const good = ok.filter((x) => x.a.tps >= 2 && x.a.level === 'good').sort((a, b) => b.m.params - a.m.params);
  return (good[0] || ok.sort((a, b) => a.m.size - b.m.size)[0]).m.id;
}
module.exports = { getPcInfo, assessModel, recommend, bandwidthGBps };
