/**
 * Every OpenRouter chat call names one preset, os-chat. The preset lives in your OpenRouter account
 * (openrouter.ai/settings/presets) and holds the provider rules. The request names the free models
 * to use, so OpenRouter picks among them and falls back on its own.
 */

export const OPENROUTER_URL = 'https://openrouter.ai/api/v1';

export const PRESET = 'os-chat';
/** What goes in a request's `model` field to use the preset. */
export const PRESET_MODEL = `@preset/${PRESET}`;

/**
 * Every call goes to the preset with these free models, best first, sent as the request's `models`.
 * OpenRouter merges a request with its preset field by field, so this list takes the place of the
 * preset's own while its provider rules still apply. Picked from openrouter.ai/models?q=free by
 * running the real brief prompt through each; see `docs/free-models.md`.
 */
export const MAIN_MODEL = 'google/gemma-4-31b-it:free';
/** Tried in this order when the main model can't answer. */
export const BACKUP_MODELS = ['nvidia/nemotron-3-ultra-550b-a55b:free', 'nvidia/nemotron-3.5-super-vl:free'] as const;
export const PRESET_MODELS = [MAIN_MODEL, ...BACKUP_MODELS] as const;

/**
 * The preset's provider rules, as set in OpenRouter. Kept here so Settings, the docs and the tests
 * say the same thing. The request doesn't send them: the preset does.
 * - Fallback between models: the main model first, then the backups in order. OpenRouter saves
 *   this as `partition: null`, its default, which is the same as "model".
 * - Within each model, the cheapest provider first.
 * - Only providers that support every parameter sent.
 * - Only providers that don't keep or train on prompts, since tool data can include email.
 * - At most $0.20 per million prompt tokens and $0.60 per million completion tokens.
 */
export const PRESET_PROVIDER = {
  sort: { by: 'price', partition: 'model' },
  allow_fallbacks: true,
  require_parameters: true,
  data_collection: 'deny',
  max_price: { prompt: 0.2, completion: 0.6 },
} as const;

/**
 * OpenRouter's router to whatever free model is up, the very last model tried.
 */
export const FREE_ROUTER = 'openrouter/free';

/**
 * The last resort, when no provider that keeps nothing could answer: the same free models, then the
 * free router, from providers that may keep or train on prompts. Many free endpoints only come that
 * way. A brief written like this says so at the top.
 */
export const LOGGING_FALLBACK = {
  models: [...PRESET_MODELS, FREE_ROUTER],
  provider: { data_collection: 'allow', allow_fallbacks: true },
} as const;

/** Free models may think before answering, so they get room for that too. Free, so it costs nothing. */
export const FREE_TOKENS = 16_000;

/** Room for the brief, with space for a model that thinks first. */
export const BRIEF_TOKENS = FREE_TOKENS;

/** "qwen/qwen3-30b-a3b-instruct-2507" reads as "qwen3-30b-a3b-instruct-2507". */
export const modelName = (id: string) => id.split('/').pop() ?? id;

/** "google/gemma-4-31b-it-20260402:free" is "google/gemma-4-31b-it". */
export const baseModel = (id: string) => id.split(':')[0]!.replace(/-\d{8}$/, '');
/** OpenRouter may answer with a dated or suffixed id, such as "google/gemma-4-31b-it-20260402:free". */
export const isMainModel = (id: string | null | undefined) => !id || baseModel(id) === baseModel(MAIN_MODEL);
