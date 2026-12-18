'use strict';
// Маскировка секретов в выводе инструментов: ключи API и токены не должны уходить модели.
const PATTERNS = [
  /sk-(?:or-|ant-|proj-|svcacct-)?[A-Za-z0-9_-]{20,}/g, /AIza[A-Za-z0-9_-]{30,}/g, /gsk_[A-Za-z0-9]{20,}/g, /csk-[A-Za-z0-9]{20,}/g,
  /ghp_[A-Za-z0-9]{30,}/g, /github_pat_[A-Za-z0-9_]{30,}/g, /xai-[A-Za-z0-9]{20,}/g, /hf_[A-Za-z0-9]{30,}/g,
  /(?<=Bearer\s)[A-Za-z0-9._~+\/-]{24,}=*/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g
];
const MASK = '[секрет скрыт]';

// getSecrets() → массив точных значений (ключи подключённых провайдеров)
function createRedactor(getSecrets) {
  return (text) => {
    let s = String(text ?? '');
    if (!s) return s;
    for (const v of getSecrets ? getSecrets() : []) if (v && v.length >= 8 && s.includes(v)) s = s.split(v).join(MASK);
    for (const rx of PATTERNS) s = s.replace(rx, MASK);
    return s;
  };
}
module.exports = { createRedactor, MASK };
