'use strict';
// Облачная синхронизация настроек и ключей через Supabase со сквозным шифрованием:
// на сервер уходит только шифртекст (AES-256-GCM, ключ из кодовой фразы через scrypt). Кодовая фраза никуда не отправляется.
const crypto = require('crypto');

const KDF = { n: 32768, r: 8, p: 1 };
const b64 = (b) => Buffer.from(b).toString('base64');
const deriveKey = (pass, salt, kdf = KDF) => crypto.scryptSync(String(pass), salt, 32, { N: kdf.n, r: kdf.r, p: kdf.p, maxmem: 128 * 1024 * 1024 });

function encryptVault(obj, passphrase, kdf = KDF) {
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', deriveKey(passphrase, salt, kdf), iv);
  const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return { ciphertext: b64(Buffer.concat([iv, c.getAuthTag(), ct])), salt: b64(salt), kdf, version: 1 };
}
function decryptVault(row, passphrase) {
  try {
    const raw = Buffer.from(row.ciphertext, 'base64'), salt = Buffer.from(row.salt, 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', deriveKey(passphrase, salt, row.kdf || KDF), raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8'));
  } catch { throw new Error('Неверная кодовая фраза или данные повреждены'); }
}

// Что синхронизируется. Параметры безопасности (доступ, права администратора, область файлов, рабочая папка) — только локальные.
const PREF_KEYS = ['auto', 'failover', 'reasoning', 'temperature', 'maxTokens', 'stream', 'language', 'voice', 'live', 'customInstructions', 'maxSteps', 'stepTimeoutSec', 'commandTimeoutSec', 'sendKey', 'fontSize', 'accent', 'fastFinish', 'notify', 'smartTools', 'orbitDismissed', 'activeProviderId'];
const PROV_KEYS = ['id', 'presetId', 'name', 'kind', 'baseUrl', 'apiKey', 'model', 'autoInclude'];

function collectVault(settings) {
  const prefs = {}; for (const k of PREF_KEYS) if (settings[k] !== undefined) prefs[k] = settings[k];
  return { v: 1, savedAt: Date.now(), providers: (settings.providers || []).filter((p) => p.presetId !== 'orbit').map((p) =>   /* встроенный Jarvis Free есть на каждом устройстве, без ключа */ Object.fromEntries(PROV_KEYS.filter((k) => p[k] !== undefined).map((k) => [k, p[k]]))), prefs };
}
function applyVault(settings, vault, mode = 'merge') {
  let added = 0, updated = 0;
  const byId = new Map((settings.providers || []).map((p) => [p.id, p]));
  if (mode === 'replace') settings.providers = [];
  for (const cp of vault.providers || []) {
    if (cp.presetId === 'orbit') continue;
    const cur = mode === 'replace' ? null : byId.get(cp.id);
    if (cur) { Object.assign(cur, cp); cur.connected = null; updated++; }
    else { settings.providers.push({ models: [], connected: null, error: '', ...cp }); added++; }
  }
  for (const [k, v] of Object.entries(vault.prefs || {})) if (PREF_KEYS.includes(k)) settings[k] = v;
  return { added, updated };
}

const errMsg = async (res) => { let t = ''; try { const j = await res.json(); t = j.msg || j.error_description || j.message || j.error || ''; } catch { /* не JSON */ } return `HTTP ${res.status}${t ? ': ' + t : ''}`; };

class Supabase {
  constructor({ url, anonKey, fetchImpl = fetch }) { this.url = String(url || '').replace(/\/+$/, ''); this.anonKey = anonKey; this.f = fetchImpl; }
  h(token) { return { apikey: this.anonKey, authorization: `Bearer ${token || this.anonKey}`, 'content-type': 'application/json' }; }
  async _auth(path, body) {
    let res; try { res = await this.f(`${this.url}${path}`, { method: 'POST', headers: this.h(), body: JSON.stringify(body) }); } catch (e) { throw new Error('Нет связи с Supabase: ' + e.message); }
    if (!res.ok) throw new Error(await errMsg(res));
    return res.json();
  }
  async signUp(email, password) { const j = await this._auth('/auth/v1/signup', { email, password }); return j.access_token ? { session: this._session(j) } : { needsConfirm: true }; }
  async signIn(email, password) { return this._session(await this._auth('/auth/v1/token?grant_type=password', { email, password })); }
  async refresh(refreshToken) { return this._session(await this._auth('/auth/v1/token?grant_type=refresh_token', { refresh_token: refreshToken })); }
  _session(j) { return { accessToken: j.access_token, refreshToken: j.refresh_token, expiresAt: Date.now() + (j.expires_in || 3600) * 1000, userId: j.user?.id, email: j.user?.email }; }
  async getVault(s) {
    const res = await this.f(`${this.url}/rest/v1/vaults?select=ciphertext,salt,kdf,version,updated_at&user_id=eq.${s.userId}`, { headers: this.h(s.accessToken) });
    if (!res.ok) throw new Error(await errMsg(res));
    return (await res.json())[0] || null;
  }
  async putVault(s, row) {
    const res = await this.f(`${this.url}/rest/v1/vaults?on_conflict=user_id`, { method: 'POST', headers: { ...this.h(s.accessToken), prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ user_id: s.userId, ...row, updated_at: new Date().toISOString() }) });
    if (!res.ok) throw new Error(await errMsg(res));
  }
}

const SCHEMA_SQL = `-- Jarvis: облачное хранилище настроек (данные зашифрованы на устройстве, сервер видит только шифртекст)
create table if not exists public.vaults (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  ciphertext text not null,
  salt       text not null,
  kdf        jsonb not null default '{}'::jsonb,
  version    int  not null default 1,
  updated_at timestamptz not null default now()
);
alter table public.vaults enable row level security;
create policy "vault_select_own" on public.vaults for select using (auth.uid() = user_id);
create policy "vault_insert_own" on public.vaults for insert with check (auth.uid() = user_id);
create policy "vault_update_own" on public.vaults for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "vault_delete_own" on public.vaults for delete using (auth.uid() = user_id);
`;

module.exports = { encryptVault, decryptVault, collectVault, applyVault, Supabase, SCHEMA_SQL, PREF_KEYS };
