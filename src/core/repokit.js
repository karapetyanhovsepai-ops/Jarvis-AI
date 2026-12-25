'use strict';
// Инспектор и генератор промптов для установки расширений / аватаров / навыков / MCP из GitHub-репозиториев.
const { parseUrl } = require('./ghskills');

const MAX_README = 3500;
const MAX_PKG = 4000;

function parseRepo(input) {
  const p = parseUrl(input);
  if (!p.owner || !p.repo) throw new Error('Укажите ссылку на репозиторий, например https://github.com/owner/repo');
  return p;
}

async function ghJson(url, f) {
  const r = await f(url, { headers: { 'User-Agent': 'Jarvis', Accept: 'application/vnd.github+json' } });
  if (r.status === 403 || r.status === 429) throw new Error('Лимит GitHub API исчерпан, попробуйте через час');
  if (r.status === 404) throw new Error('Репозиторий не найден (приватный или неверная ссылка)');
  if (!r.ok) throw new Error('GitHub: ошибка ' + r.status);
  return r.json();
}

async function rawText(owner, repo, ref, filePath, f, maxLen) {
  const url = `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(ref)}/${filePath.split('/').map(encodeURIComponent).join('/')}`;
  try {
    const r = await f(url, { headers: { 'User-Agent': 'Jarvis' } });
    if (!r.ok) return '';
    const t = await r.text();
    return t.length > maxLen ? t.slice(0, maxLen) + '\n…' : t;
  } catch { return ''; }
}

function classifyRepo({ meta = {}, tree = [], pkg = null, readme = '' }) {
  const paths = tree.filter((e) => e && e.type === 'blob').map((e) => e.path);
  const lowText = `${meta.name || ''} ${meta.description || ''} ${(meta.topics || []).join(' ')} ${readme}`.toLowerCase();
  const skills = paths.filter((p) => /(^|\/)SKILL\.md$/.test(p)).map((p) => p.replace(/\/?SKILL\.md$/, '') || meta.name || 'skill');
  const kinds = [];
  const hints = [];

  if (skills.length) {
    kinds.push('skill');
    hints.push(`Найдено навыков (SKILL.md): ${skills.length} (${skills.slice(0, 6).join(', ')}${skills.length > 6 ? '…' : ''}). Можно установить сразу в папку навыков Jarvis.`);
  }

  const pkgDeps = { ...(pkg?.dependencies || {}), ...(pkg?.devDependencies || {}), ...(pkg?.peerDependencies || {}) };
  const hasMcpDep = Object.keys(pkgDeps).some((k) => /modelcontextprotocol|mcp/i.test(k));
  const hasMcpBin = pkg?.bin && /mcp/i.test(JSON.stringify(pkg.bin));
  if (hasMcpDep || hasMcpBin || /\bmcp\b.*server|"mcpServers"|modelcontextprotocol/i.test(lowText)) {
    kinds.push('mcp');
    const pkgName = pkg?.name ? `npx -y ${pkg.name}` : 'npx -y <package>';
    hints.push(`Похоже на MCP-сервер. Проверьте команду запуска (например: ${pkgName}) и добавьте в Настройки → Инструменты (MCP).`);
  }

  const hasWebglOrShader = paths.some((p) => /(shader|glsl|avatar|face|webgl|canvas|sprite|lottie|rive)/i.test(p));
  const isAvatar = /\b(avatar|face|mascot|character|expression|emotion|orb|visi)\b/i.test(`${meta.name || ''} ${meta.description || ''} ${(meta.topics || []).join(' ')}`) && (hasWebglOrShader || paths.some((p) => /\.(svg|webp|png|gif)$/i.test(p)));
  if (isAvatar) {
    kinds.push('avatar');
    hints.push('Похоже на визуальный аватар/персонаж. Если это React/TS-модуль без тяжёлых зависимостей — его core можно собрать через esbuild в src/shared/ и подключить в обычном окне и в Live-кружке.');
  }

  if (paths.some((p) => /\.(css|scss)$/i.test(p)) && paths.some((p) => /\.(html|tsx|jsx|vue|svelte)$/i.test(p)) && !isAvatar) {
    kinds.push('ui');
    hints.push('Содержит UI-компоненты или стили. Можно адаптировать внешний вид или скопировать нужные компоненты в src/renderer/.');
  }

  if (!kinds.length) {
    if (pkg) {
      kinds.push('package');
      hints.push(`Пакет ${pkg.name || meta.name} (${meta.language || 'JS/TS'}). Можно подключить как зависимость, скрипт или оформить инструкцией в виде SKILL.md.`);
    } else if (paths.some((p) => /\.py$/i.test(p))) {
      kinds.push('python');
      hints.push('Python-репозиторий. Можно запускать через run_command или обернуть в навык SKILL.md / локальный MCP-сервер.');
    } else {
      kinds.push('other');
      hints.push('Произвольный репозиторий. Изучите README.md и выберите, нужно ли скопировать ресурсы, добавить навык или изменить настройки Jarvis.');
    }
  }

  const license = (meta.license && (meta.license.spdx_id || meta.license.name)) || (pkg?.license) || 'не указана';
  const permissive = /^(MIT|Apache-2\.0|BSD|ISC|CC0|Unlicense|0BSD)/i.test(String(license));
  const recommendedAction = kinds.includes('skill') ? 'install-skill' : kinds.includes('mcp') ? 'configure-mcp' : kinds.includes('avatar') ? 'integrate-avatar' : 'agent-prompt';

  return {
    kinds,
    primaryKind: kinds[0],
    skills,
    hasPackageJson: !!pkg,
    hasReactPeer: !!(pkg?.peerDependencies?.react),
    license,
    permissive,
    recommendedAction,
    hints
  };
}

async function inspectRepo(input, f = fetch) {
  const parsed = parseRepo(input);
  const meta = await ghJson(`https://api.github.com/repos/${parsed.owner}/${parsed.repo}`, f);
  const ref = parsed.ref || meta.default_branch || 'main';
  const treeResp = await ghJson(`https://api.github.com/repos/${parsed.owner}/${parsed.repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`, f);
  const tree = Array.isArray(treeResp.tree) ? treeResp.tree : [];

  const pkgEntry = tree.find((e) => e.type === 'blob' && e.path === 'package.json');
  let pkg = null;
  if (pkgEntry) {
    const rawPkg = await rawText(parsed.owner, parsed.repo, ref, 'package.json', f, MAX_PKG);
    try { pkg = JSON.parse(rawPkg); } catch { pkg = null; }
  }
  const readmeEntry = tree.find((e) => e.type === 'blob' && /^readme\.md$/i.test(e.path));
  const readme = readmeEntry ? await rawText(parsed.owner, parsed.repo, ref, readmeEntry.path, f, MAX_README) : '';

  const analysis = classifyRepo({ meta, tree, pkg, readme });
  const topFiles = tree.filter((e) => e.type === 'blob').map((e) => e.path).slice(0, 60);

  return {
    ok: true,
    owner: parsed.owner,
    repo: parsed.repo,
    fullName: meta.full_name || `${parsed.owner}/${parsed.repo}`,
    url: meta.html_url || `https://github.com/${parsed.owner}/${parsed.repo}`,
    ref,
    description: meta.description || '',
    stars: meta.stargazers_count || 0,
    language: meta.language || '',
    topics: Array.isArray(meta.topics) ? meta.topics : [],
    pushedAt: meta.pushed_at || '',
    pkg: pkg ? { name: pkg.name, version: pkg.version, description: pkg.description, license: pkg.license, scripts: pkg.scripts, bin: pkg.bin, peerDependencies: pkg.peerDependencies, dependencies: pkg.dependencies } : null,
    readme,
    topFiles,
    analysis
  };
}

const KIND_LABELS = {
  skill: 'Навыки (SKILL.md)',
  mcp: 'MCP-сервер',
  avatar: 'Аватар / Визуальный модуль',
  ui: 'UI-компоненты / Стили',
  package: 'Библиотека / Пакет',
  python: 'Python-инструмент',
  other: 'Репозиторий'
};

function buildAgentPrompt(info, opts = {}) {
  const goal = String(opts.goal || '').trim();
  const a = info.analysis || {};
  const kindText = (a.kinds || []).map((k) => KIND_LABELS[k] || k).join(', ') || 'Репозиторий';
  const lines = [
    `Установи и аккуратно интегрируй в мой Jarvis возможности из GitHub-репозитория: ${info.url}`,
    '',
    '### Что уже известно о репозитории',
    `- Название: ${info.fullName}`,
    info.description ? `- Описание: ${info.description}` : null,
    `- Тип: ${kindText}`,
    `- Лицензия: ${info.license || 'не указана'}${a.permissive ? ' (разрешительная)' : ' (проверь условия использования!)'}`,
    info.language ? `- Язык: ${info.language}` : null,
    info.stars ? `- Звёзд: ${info.stars}` : null,
    a.skills?.length ? `- Найдены SKILL.md: ${a.skills.slice(0, 12).join(', ')}` : null,
    goal ? `- Моя цель: ${goal}` : null,
    '',
    '### Что нужно сделать',
    '1. Вызови `inspect_github_repo` для этого URL (если ещё не проверено) и изучи README, лицензию и структуру файлов.',
    '2. Проверь безопасность: не запускай неизвестные скрипты и не добавляй недоверенные MCP-серверы без моего явного подтверждения.',
  ];

  if (a.kinds?.includes('skill')) {
    lines.push('3. Установи подходящие навыки через `install_github_skills` (или сохрани в папку навыков Jarvis) и объясни, как ими пользоваться.');
  } else if (a.kinds?.includes('mcp')) {
    lines.push('3. Подготовь JSON-конфигурацию MCP-сервера (команда, аргументы, нужные env-переменные без секретов) и покажи мне, чтобы добавить её в Настройки → Инструменты (MCP).');
  } else if (a.kinds?.includes('avatar')) {
    lines.push('3. Если это автономный модуль (например, WebGL/Canvas/SVG-аватар), проверь лицензию, собери/адаптируй core без лишних зависимостей в `src/shared/`, подключи в основном окне и в кружочном Live-режиме (`src/live/`), а затем обнови настройки через `settings_change`.');
  } else {
    lines.push('3. Определи лучший способ интеграции для Jarvis: (а) навык `SKILL.md` в папке навыков, (б) MCP-сервер, (в) ресурс/модуль в `src/` или (г) обновление настроек через `settings_change`.');
  }

  lines.push(
    '4. Если меняешь настройки Jarvis, сначала покажи diff и применяй через `settings_change` (безопасные ключи: `language`, `accent`, `fontSize`, `customInstructions`, `avatar.*`, `live.*`).',
    '5. Запусти тесты или проверь работоспособность, и коротко отчитайся: что установлено, какие настройки изменены, как откатить и что ещё можно улучшить.'
  );

  return lines.filter((x) => x !== null).join('\n');
}

function repoTools(api) {
  return [
    {
      name: 'inspect_github_repo',
      category: 'web',
      danger: false,
      description: 'Inspect a public GitHub repository (metadata, license, README excerpt, file list, package.json) and classify how it can be installed into Jarvis (SKILL.md skills, MCP server, avatar/visual module, UI theme, or library). Also returns a tailored integration plan.',
      schema: {
        type: 'object',
        properties: { url: { type: 'string', description: 'GitHub repo URL or owner/repo' } },
        required: ['url']
      },
      summarize: (a) => String(a.url || '').slice(0, 90),
      async run(a) {
        const info = await api.inspect(a.url);
        return JSON.stringify({
          fullName: info.fullName,
          url: info.url,
          description: info.description,
          stars: info.stars,
          language: info.language,
          license: info.analysis.license,
          kinds: info.analysis.kinds,
          skills: info.analysis.skills,
          hints: info.analysis.hints,
          pkg: info.pkg ? { name: info.pkg.name, version: info.pkg.version, bin: info.pkg.bin, peerDependencies: info.pkg.peerDependencies } : null,
          topFiles: info.topFiles.slice(0, 40),
          readme: info.readme.slice(0, 2200)
        }, null, 2);
      }
    },
    {
      name: 'install_github_skills',
      category: 'general',
      danger: true,
      noSession: true,
      description: 'Find and install SKILL.md skills from a public GitHub repository into Jarvis skills folder. Requires user approval.',
      schema: {
        type: 'object',
        properties: { url: { type: 'string', description: 'GitHub repo URL or owner/repo' } },
        required: ['url']
      },
      summarize: (a) => String(a.url || '').slice(0, 90),
      preview: (a) => `Установить навыки (SKILL.md) из GitHub-репозитория:\n${a.url}`,
      async run(a) {
        const r = await api.installSkills(a.url);
        if (!r.ok) return 'ERROR: ' + (r.error || 'failed');
        return `Installed ${r.added} skill(s) from ${a.url}` + (r.names?.length ? `: ${r.names.join(', ')}` : '') + (r.errors?.length ? `\nWarnings: ${r.errors.join('; ')}` : '');
      }
    }
  ];
}

module.exports = { parseRepo, classifyRepo, inspectRepo, buildAgentPrompt, repoTools, KIND_LABELS };
