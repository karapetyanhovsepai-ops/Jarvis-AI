'use strict';
const fs = require('fs');
const path = require('path');

const DEFAULTS = () => ({
  providers: [], activeProviderId: '', workspace: '', access: 'full', toolToggles: {},
  auto: { enabled: false, prefer: 'balanced', orbitForSimple: false },      // авто-выбор модели
  failover: true,                                      // переключаться на другой аккаунт при лимитах
  voice: { providerId: '', model: '', language: 'ru' },
  reasoning: 'auto',            // auto | off | low | medium | high
  temperature: null, maxTokens: 8192, stream: true, language: 'auto',
  autoApproveFiles: false, commandTimeoutSec: 120, notify: true, accent: 'violet',
  retryRounds: 2,               // сколько раз повторять круг при перегрузке/лимитах
  perf: { disableGpu: false },
  maxAgents: 3,
  look: { icon: 0, glass: 0, bg: 'aurora', radius: 16, glow: true, agentCursor: true, v: 3 },
  schedules: [],
  local: { enabled: false, model: '', port: 8099 },
  telegram: { enabled: false, token: '', chats: [], autoReply: false, chatMap: {} },
  live: { voice: '', rate: 1, pauseMs: 1100, speak: true, hotkey: true, tts: 'edge', elevenKey: '', elevenVoice: '', subtitles: false, lang: 'auto', voiceGender: 'f', bargeIn: true, sounds: true, autoSpeak: false, pos: null },   // голосовой Live-режим
  avatar: { enabled: true, figure: 'visitor', head: '', body: '', restingMood: 'calm', expressiveness: 0.9, spikiness: 0.3, followPointer: true, ballWhileWorking: true, showInWelcome: true, showInHeader: true, showInMessages: true, liveMode: 'visi', liveFraming: 'face', liveCircleStyle: 'glow' },
  extensions: [],                                      // установленные/сохранённые расширения из GitHub
  smartTools: true, memoryEnabled: true, skillsEnabled: true, skillsDisabled: [], redactSecrets: true, fullAutonomy: false,
  allowAdmin: false, fsScope: 'workspace',          // права администратора и работа вне рабочей папки — только по явному разрешению
  mcp: { servers: [] }, cloud: { url: '', anonKey: '', email: '', refreshToken: '', userId: '' },
  fastFinish: true,                                    // не звать модель после простых «открой/закрой»
  orbitDismissed: false,                               // пользователь удалил встроенный Jarvis Free
  customInstructions: '', maxSteps: 40, stepTimeoutSec: 90, sendKey: 'enter', fontSize: 'md'
});

function atomicWrite(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

// crypto: { encrypt(str) -> str, decrypt(str) -> str } — в Electron это safeStorage.
class Store {
  constructor(dir, crypto) {
    this.dir = dir;
    this.crypto = crypto || { encrypt: (s) => s, decrypt: (s) => s };
    this.settingsFile = path.join(dir, 'settings.json');
    this.chatsDir = path.join(dir, 'chats');
  }

  loadSettings() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.settingsFile, 'utf8'));
      const d = DEFAULTS();
      const s = { ...d, ...raw, auto: { ...d.auto, ...(raw.auto || {}) }, voice: { ...d.voice, ...(raw.voice || {}) }, live: { ...d.live, ...(raw.live || {}) }, avatar: { ...d.avatar, ...(raw.avatar || {}) }, extensions: Array.isArray(raw.extensions) ? raw.extensions : [], perf: { ...d.perf, ...(raw.perf || {}) }, telegram: { ...d.telegram, ...(raw.telegram || {}) }, local: { ...d.local, ...(raw.local || {}) }, look: (raw.look && raw.look.v === 3) ? { ...d.look, ...raw.look } : { ...d.look, icon: (raw.look || {}).icon || 0, glass: (raw.look || {}).glass || 0, glow: (raw.look || {}).glow !== false } };
      for (const p of s.providers) p.apiKey = this.crypto.decrypt(p.apiKey || '');
      s.mcp = { servers: [], ...(raw.mcp || {}) }; s.cloud = { ...d.cloud, ...(raw.cloud || {}) };
      for (const m of s.mcp.servers) for (const k of Object.keys(m.env || {})) m.env[k] = this.crypto.decrypt(m.env[k] || '');
      s.cloud.refreshToken = this.crypto.decrypt(s.cloud.refreshToken || '');
      s.live.elevenKey = this.crypto.decrypt(s.live.elevenKey || '');
      s.telegram.token = this.crypto.decrypt(s.telegram.token || '');
      return s;
    } catch (e) {
      if (e.code !== 'ENOENT') { try { fs.copyFileSync(this.settingsFile, this.settingsFile + '.bad'); } catch { /* ignore */ } }
      return DEFAULTS();
    }
  }

  saveSettings(s) {
    const copy = { ...s, providers: s.providers.map((p) => ({ ...p, apiKey: this.crypto.encrypt(p.apiKey || '') })),
      mcp: { servers: (s.mcp?.servers || []).map((m) => ({ ...m, env: Object.fromEntries(Object.entries(m.env || {}).map(([k, v]) => [k, this.crypto.encrypt(String(v))])) })) },
      cloud: { ...(s.cloud || {}), refreshToken: this.crypto.encrypt((s.cloud || {}).refreshToken || '') },
      live: { ...(s.live || {}), elevenKey: this.crypto.encrypt((s.live || {}).elevenKey || '') },
      telegram: { ...(s.telegram || {}), token: this.crypto.encrypt((s.telegram || {}).token || '') } };
    atomicWrite(this.settingsFile, JSON.stringify(copy, null, 2));
  }

  listChats() {
    try {
      return fs.readdirSync(this.chatsDir).filter((f) => f.endsWith('.json')).map((f) => {
        try { const c = JSON.parse(fs.readFileSync(path.join(this.chatsDir, f), 'utf8')); return { id: c.id, title: c.title, updated: c.updated, agent: c.agent ? { name: c.agent.name, role: c.agent.role, main: !!c.agent.main, sub: !!c.agent.sub, parentId: c.agent.parentId || '', providerId: c.agent.providerId || '', model: c.agent.model || '' } : undefined, tokens: c.tokens ? (c.tokens.in || 0) + (c.tokens.out || 0) : 0 }; }
        catch { return null; }
      }).filter(Boolean).sort((a, b) => b.updated - a.updated);
    } catch { return []; }
  }

  getChat(id) {
    try { return JSON.parse(fs.readFileSync(this.chatFile(id), 'utf8')); } catch { return null; }
  }

  saveChat(chat) {
    // Скриншоты на диск не пишем: они большие и устаревают.
    const history = chat.history.map((m) => {
      if (!m.images?.length) return m;
      // Картинки на диск не пишем: они большие. У сообщения пользователя помним только количество.
      return m.role === 'tool' ? { ...m, images: undefined, text: (m.text || '') + '\n[изображение не сохранено]' } : { ...m, images: undefined, imageCount: m.images.length };
    });
    atomicWrite(this.chatFile(chat.id), JSON.stringify({ ...chat, history }));
  }

  deleteChat(id) { try { fs.unlinkSync(this.chatFile(id)); } catch { /* ignore */ } }

  chatFile(id) { return path.join(this.chatsDir, String(id).replace(/[^\w-]/g, '') + '.json'); }
}

module.exports = { Store };
