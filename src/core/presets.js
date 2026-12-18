'use strict';
// Каталог провайдеров. Любого из них можно подключить сколько угодно раз (несколько аккаунтов и ключей).
// Все, кроме Anthropic, работают через OpenAI-совместимый API; адрес можно изменить вручную.
// group: builtin | free | paid | local | custom.  keyPattern — как выглядит ключ (для подхвата из буфера обмена).
const P = (id, name, group, baseUrl, keyUrl, note, extra = {}) => ({
  id, name, group, kind: 'openai', baseUrl, keyUrl, note, keyPattern: '', needsKey: true, free: group === 'free' || group === 'local', ...extra
});

const PRESETS = [
  P('orbit', 'Jarvis Free', 'builtin', 'https://text.pollinations.ai/openai', '',
    'Встроенная бесплатная модель «orbit»: работает сразу, без ключа и регистрации. Это общий публичный сервис (Pollinations): возможны очереди и сбои, лимит запроса 16 000 символов, не отправляйте пароли и личные данные. Для надёжной работы подключите свой ключ.',
    { needsKey: false, builtin: true, free: true }),

  // ---- роутеры: один вход ко многим провайдерам ----
  P('omniroute', 'OmniRoute (умный роутер)', 'router', 'http://localhost:20128/v1', 'http://localhost:20128/dashboard/api-manager',
    'Локальный роутер: одна точка входа ко многим провайдерам с автопереключением. В OmniRoute откройте «Менеджер API» → «Создать ключ API» и скопируйте ключ сюда. Модель «auto» — умный выбор самого OmniRoute, комбо — ваши группы провайдеров.',
    { keyPattern: '^sk-[A-Za-z0-9_-]{8,}$', free: true, gateway: true, probe: true, startHint: 'Запустите OmniRoute (команда omniroute или его значок): он слушает порт 20128.' }),

  // ---- бесплатные и с бесплатным тарифом ----
  P('openrouter', 'OpenRouter', 'free', 'https://openrouter.ai/api/v1', 'https://openrouter.ai/settings/keys',
    'Сотни моделей. Вход через браузер выдаёт ключ автоматически; есть бесплатные модели (:free).', { oauth: 'openrouter', keyPattern: '^sk-or-[A-Za-z0-9_-]{20,}$' }),
  P('gemini', 'Google Gemini', 'free', 'https://generativelanguage.googleapis.com/v1beta/openai', 'https://aistudio.google.com/apikey',
    'Бесплатный ключ в Google AI Studio (есть дневные лимиты).', { keyPattern: '^AIza[A-Za-z0-9_-]{30,}$' }),
  P('groq', 'Groq', 'free', 'https://api.groq.com/openai/v1', 'https://console.groq.com/keys',
    'Бесплатный тариф, очень быстро. Также распознаёт речь (whisper) для голосового ввода.', { keyPattern: '^gsk_[A-Za-z0-9]{20,}$' }),
  P('cerebras', 'Cerebras', 'free', 'https://api.cerebras.ai/v1', 'https://cloud.cerebras.ai', 'Бесплатный тариф, очень быстрый инференс.', { keyPattern: '^csk-[A-Za-z0-9]{20,}$' }),
  P('github', 'GitHub Models', 'free', 'https://models.github.ai/inference', 'https://github.com/settings/personal-access-tokens/new',
    'Токен GitHub с правом models:read, бесплатно с лимитами.', { keyPattern: '^(ghp_|github_pat_)[A-Za-z0-9_]{20,}$' }),
  P('mistral', 'Mistral', 'free', 'https://api.mistral.ai/v1', 'https://console.mistral.ai/api-keys', 'Есть бесплатный тариф для экспериментов.'),
  P('sambanova', 'SambaNova', 'free', 'https://api.sambanova.ai/v1', 'https://cloud.sambanova.ai/apis', 'Быстрые Llama/DeepSeek, бесплатный тариф.'),
  P('nvidia', 'NVIDIA NIM', 'free', 'https://integrate.api.nvidia.com/v1', 'https://build.nvidia.com/settings/api-keys', 'Бесплатные кредиты для разработчиков.', { keyPattern: '^nvapi-[A-Za-z0-9_-]{20,}$' }),
  P('huggingface', 'Hugging Face', 'free', 'https://router.huggingface.co/v1', 'https://huggingface.co/settings/tokens', 'Токен Hugging Face; бесплатная квота.', { keyPattern: '^hf_[A-Za-z0-9]{20,}$' }),
  P('cohere', 'Cohere', 'free', 'https://api.cohere.com/compatibility/v1', 'https://dashboard.cohere.com/api-keys', 'Пробный ключ бесплатно (с ограничениями).'),
  P('hyperbolic', 'Hyperbolic', 'free', 'https://api.hyperbolic.xyz/v1', 'https://app.hyperbolic.xyz/settings', 'Стартовые бесплатные кредиты.'),
  P('chutes', 'Chutes', 'free', 'https://llm.chutes.ai/v1', 'https://chutes.ai', 'Недорогие и бесплатные открытые модели.', { keyPattern: '^cpk_[A-Za-z0-9._-]{20,}$' }),
  P('cloudflare', 'Cloudflare Workers AI', 'free', 'https://api.cloudflare.com/client/v4/accounts/ВАШ_ACCOUNT_ID/ai/v1', 'https://dash.cloudflare.com/profile/api-tokens',
    'Бесплатный дневной лимит. Замените ВАШ_ACCOUNT_ID в адресе на идентификатор аккаунта Cloudflare.'),
  P('siliconflow', 'SiliconFlow', 'free', 'https://api.siliconflow.com/v1', 'https://cloud.siliconflow.com/account/ak', 'Много открытых моделей, часть бесплатна.', { keyPattern: '^sk-[A-Za-z0-9]{30,}$' }),
  P('together', 'Together AI', 'free', 'https://api.together.xyz/v1', 'https://api.together.ai/settings/api-keys', 'Открытые модели; бывают бесплатные.'),

  // ---- платные ----
  P('openai', 'OpenAI', 'paid', 'https://api.openai.com/v1', 'https://platform.openai.com/api-keys', 'Платный API (GPT). Также распознаёт речь для голосового ввода.', { keyPattern: '^sk-(proj-|svcacct-)?[A-Za-z0-9_-]{20,}$' }),
  P('anthropic', 'Anthropic (Claude)', 'paid', 'https://api.anthropic.com', 'https://console.anthropic.com/settings/keys', 'Платный API Claude.', { kind: 'anthropic', keyPattern: '^sk-ant-[A-Za-z0-9_-]{20,}$' }),
  P('xai', 'xAI (Grok)', 'paid', 'https://api.x.ai/v1', 'https://console.x.ai', 'Платный API Grok.', { keyPattern: '^xai-[A-Za-z0-9]{20,}$' }),
  P('deepseek', 'DeepSeek', 'paid', 'https://api.deepseek.com/v1', 'https://platform.deepseek.com/api_keys', 'Очень дёшево.'),
  P('moonshot', 'Moonshot (Kimi)', 'paid', 'https://api.moonshot.ai/v1', 'https://platform.moonshot.ai/console/api-keys', 'Kimi, сильные модели для агентов.'),
  P('zai', 'Z.ai (GLM)', 'paid', 'https://api.z.ai/api/paas/v4', 'https://z.ai/manage-apikey/apikey-list', 'GLM от Zhipu AI (международный адрес).'),
  P('dashscope', 'Alibaba Qwen (DashScope)', 'paid', 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', 'https://bailian.console.alibabacloud.com/?apiKey=1', 'Модели Qwen (международный адрес).'),
  P('fireworks', 'Fireworks AI', 'paid', 'https://api.fireworks.ai/inference/v1', 'https://fireworks.ai/account/api-keys', 'Быстрые открытые модели.', { keyPattern: '^fw_[A-Za-z0-9]{20,}$' }),
  P('deepinfra', 'DeepInfra', 'paid', 'https://api.deepinfra.com/v1/openai', 'https://deepinfra.com/dash/api_keys', 'Много открытых моделей, оплата за использование.'),
  P('novita', 'Novita AI', 'paid', 'https://api.novita.ai/v3/openai', 'https://novita.ai/settings/key-management', 'Открытые модели, оплата за использование.'),
  P('nebius', 'Nebius AI Studio', 'paid', 'https://api.studio.nebius.com/v1', 'https://studio.nebius.com/settings/api-keys', 'Открытые модели в облаке Nebius.'),

  // ---- локальные ----
  P('ollama', 'Ollama', 'local', 'http://localhost:11434/v1', 'https://ollama.com/download', 'Работает на вашем ПК, ключ не нужен.', { needsKey: false }),
  P('lmstudio', 'LM Studio', 'local', 'http://localhost:1234/v1', 'https://lmstudio.ai', 'Запустите Local Server в LM Studio.', { needsKey: false }),
  P('llamacpp', 'llama.cpp server', 'local', 'http://localhost:8080/v1', 'https://github.com/ggml-org/llama.cpp', 'llama-server на вашем ПК, ключ не нужен.', { needsKey: false }),
  P('vllm', 'vLLM', 'local', 'http://localhost:8000/v1', 'https://docs.vllm.ai', 'Свой сервер vLLM.', { needsKey: false }),
  P('jan', 'Jan', 'local', 'http://localhost:1337/v1', 'https://jan.ai', 'Включите Local API Server в Jan.', { needsKey: false }),
  P('localai', 'LocalAI', 'local', 'http://localhost:8080/v1', 'https://localai.io', 'Локальный сервер LocalAI.', { needsKey: false }),
  P('koboldcpp', 'KoboldCpp', 'local', 'http://localhost:5001/v1', 'https://github.com/LostRuins/koboldcpp', 'Локальный KoboldCpp.', { needsKey: false }),
  P('textgen', 'text-generation-webui', 'local', 'http://localhost:5000/v1', 'https://github.com/oobabooga/text-generation-webui', 'Запустите с флагом --api.', { needsKey: false }),

  // ---- ещё провайдеры (если адрес изменился — используйте «Добавить по ссылке») ----
  P('perplexity', 'Perplexity (Sonar)', 'paid', 'https://api.perplexity.ai', 'https://www.perplexity.ai/settings/api', 'Модели Sonar с поиском в интернете. Список моделей сервис не отдаёт: добавьте модель вручную (sonar, sonar-pro).', { keyPattern: '^pplx-[A-Za-z0-9]{20,}$' }),
  P('opencodezen', 'OpenCode Zen', 'free', 'https://opencode.ai/zen/v1', 'https://opencode.ai/auth', 'Шлюз к моделям для кодинга; часть моделей бесплатна.'),
  P('vercel', 'Vercel AI Gateway', 'router', 'https://ai-gateway.vercel.sh/v1', 'https://vercel.com/dashboard/ai-gateway', 'Один ключ ко многим провайдерам через Vercel.', { gateway: true }),
  P('litellm', 'LiteLLM (свой прокси)', 'router', 'http://localhost:4000/v1', '', 'Локальный прокси LiteLLM: объединяет сотню провайдеров. Ключ — master key вашего прокси.', { needsKey: false, probe: true, gateway: true, free: true }),
  P('codestral', 'Mistral Codestral', 'free', 'https://codestral.mistral.ai/v1', 'https://console.mistral.ai/codestral', 'Модели для кода, отдельный бесплатный ключ Codestral.'),
  P('scaleway', 'Scaleway AI', 'paid', 'https://api.scaleway.ai/v1', 'https://console.scaleway.com/iam/api-keys', 'Европейский хостинг открытых моделей.'),
  P('ovh', 'OVHcloud AI Endpoints', 'paid', 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1', 'https://endpoints.ai.cloud.ovh.net', 'Открытые модели в европейском облаке.'),
  P('ai21', 'AI21 (Jamba)', 'paid', 'https://api.ai21.com/studio/v1', 'https://studio.ai21.com/account/api-key', 'Модели Jamba, длинный контекст.'),
  P('venice', 'Venice AI', 'paid', 'https://api.venice.ai/api/v1', 'https://venice.ai/settings/api', 'Приватные открытые модели без цензуры.'),
  P('featherless', 'Featherless', 'paid', 'https://api.featherless.ai/v1', 'https://featherless.ai/account/api-keys', 'Тысячи открытых моделей с Hugging Face по подписке.'),
  P('parasail', 'Parasail', 'paid', 'https://api.parasail.io/v1', 'https://www.saas.parasail.io/keys', 'Открытые модели, оплата за использование.'),
  P('lambda', 'Lambda Inference', 'paid', 'https://api.lambda.ai/v1', 'https://cloud.lambda.ai/api-keys', 'Открытые модели на GPU Lambda.'),
  P('baseten', 'Baseten', 'paid', 'https://inference.baseten.co/v1', 'https://app.baseten.co/settings/api_keys', 'Готовые API открытых моделей.'),
  P('friendli', 'FriendliAI', 'paid', 'https://api.friendli.ai/serverless/v1', 'https://friendli.ai/suite/setting/tokens', 'Быстрый инференс открытых моделей.'),
  P('inception', 'Inception Labs (Mercury)', 'paid', 'https://api.inceptionlabs.ai/v1', 'https://platform.inceptionlabs.ai/dashboard/api-keys', 'Диффузионные языковые модели Mercury: очень быстрые.'),
  P('kluster', 'Kluster.ai', 'paid', 'https://api.kluster.ai/v1', 'https://platform.kluster.ai/apikeys', 'Дешёвый инференс открытых моделей.'),
  P('nscale', 'Nscale', 'paid', 'https://inference.api.nscale.com/v1', 'https://console.nscale.com', 'Европейский GPU-облачный инференс.'),
  P('llamaapi', 'Meta Llama API', 'paid', 'https://api.llama.com/compat/v1', 'https://llama.developer.meta.com', 'Официальный API моделей Llama.'),
  P('zhipu', 'Zhipu BigModel (GLM, Китай)', 'paid', 'https://open.bigmodel.cn/api/paas/v4', 'https://open.bigmodel.cn/usercenter/apikeys', 'Китайская платформа GLM (для международной используйте Z.ai).'),
  P('qianfan', 'Baidu Qianfan (ERNIE)', 'paid', 'https://qianfan.baidubce.com/v2', 'https://console.bce.baidu.com/iam/#/iam/apikey/list', 'Модели ERNIE от Baidu.'),
  P('volcengine', 'Volcengine Ark (Doubao)', 'paid', 'https://ark.cn-beijing.volces.com/api/v3', 'https://console.volcengine.com/ark', 'Модели Doubao от ByteDance. Имя модели — id эндпоинта из консоли.'),
  P('hunyuan', 'Tencent Hunyuan', 'paid', 'https://api.hunyuan.cloud.tencent.com/v1', 'https://console.cloud.tencent.com/hunyuan/api-key', 'Модели Hunyuan от Tencent.'),
  P('minimax', 'MiniMax', 'paid', 'https://api.minimax.io/v1', 'https://platform.minimax.io/user-center/basic-information/interface-key', 'Модели MiniMax (M-серия).'),
  P('stepfun', 'StepFun', 'paid', 'https://api.stepfun.com/v1', 'https://platform.stepfun.com/interface-key', 'Модели Step.'),
  P('yi', '01.AI (Yi)', 'paid', 'https://api.lingyiwanwu.com/v1', 'https://platform.lingyiwanwu.com/apikeys', 'Модели Yi.'),

  // ---- свои ----
  P('custom', 'Свой endpoint (OpenAI-совместимый)', 'custom', '', '', 'Любой сервис с OpenAI-совместимым API: вставьте ссылку и ключ, остальное Jarvis определит сам (кнопка «Добавить по ссылке»). Можно добавить сколько угодно.', { free: false }),
];

const GROUPS = [
  ['builtin', 'ВСТРОЕННЫЙ'], ['router', 'РОУТЕРЫ (ОДИН ВХОД КО МНОГИМ)'], ['free', 'БЕСПЛАТНЫЕ И С БЕСПЛАТНЫМ ТАРИФОМ'], ['paid', 'ПЛАТНЫЕ'], ['local', 'ЛОКАЛЬНЫЕ (НА ВАШЕМ ПК)'], ['custom', 'СВОЙ ENDPOINT']
];

for (const p of PRESETS) if (p.group === 'local' && p.probe === undefined) p.probe = true;   // локальные серверы определяются автоматически

module.exports = { PRESETS, GROUPS, byId: (id) => PRESETS.find((p) => p.id === id) };
