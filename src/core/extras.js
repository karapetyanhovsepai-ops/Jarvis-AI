'use strict';
// Прочие инструменты: вопрос пользователю и изменение настроек самим агентом (с подтверждением, журналом и откатом).

const askUserTool = () => ({
  name: 'ask_user', category: 'general', danger: false,
  description: 'Ask the user a question and wait for the answer. Use it when you need a decision or missing information. Give options for quick choices.',
  schema: { type: 'object', properties: { question: { type: 'string' }, options: { type: 'array', items: { type: 'string' } } }, required: ['question'] },
  summarize: (a) => String(a.question || '').slice(0, 90),
  async run(a, ctx) {
    if (!ctx.askUser) return 'ERROR: asking the user is not available here';
    const ans = await ctx.askUser({ question: String(a.question || ''), options: Array.isArray(a.options) ? a.options.slice(0, 8).map(String) : [] });
    return ans ? `User answered: ${ans}` : 'The user did not answer (cancelled).';
  }
});

// api: { preview(patch) → string, apply(patch) → string, revert(id) → string, list() → string }
const settingsTools = (api) => [
  { name: 'settings_change', category: 'general', danger: true, noSession: true,
    description: 'Change Jarvis app settings (e.g. {"language":"ru","reasoning":"low","auto":{"enabled":true},"accent":"blue"}). Shows the user a diff and needs approval. Cannot touch API keys, security, workspace or administrator settings.',
    schema: { type: 'object', properties: { patch: { type: 'object' } }, required: ['patch'] },
    summarize: (a) => Object.keys(a.patch || {}).join(', '), preview: (a) => api.preview(a.patch || {}),
    async run(a) { return api.apply(a.patch || {}); } },
  { name: 'settings_revert', category: 'general', danger: true, noSession: true, description: 'Undo a previous settings_change by its audit id (see settings_audit).',
    schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] }, summarize: (a) => String(a.id || ''), preview: (a) => `Откатить изменение настроек ${a.id}`,
    async run(a) { return api.revert(String(a.id)); } },
  { name: 'settings_audit', category: 'general', danger: false, description: 'List recent settings changes made by the agent.', schema: { type: 'object', properties: {} }, async run() { return api.list(); } }
];

module.exports = { askUserTool, settingsTools };
