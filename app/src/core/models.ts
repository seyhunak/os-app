/**
 * The model that writes every brief, run on this phone with llama.cpp. It's downloaded once from
 * Ollama's registry, as the same GGUF file `ollama pull qwen3.5:4b` fetches, so nothing is sent to
 * any AI service and there's no key or account to pay for.
 */
export const LOCAL_MODEL = {
  /** Ollama's name for it. */
  id: 'qwen3.5:4b',
  name: 'Qwen 3.5 4B',
  /** The model layer of Ollama's `qwen3.5:4b` manifest: text weights only, without the image projector. */
  digest: 'sha256:a9d0a3e1d8c91732a3812becd31f8d4a8ff57414903f226306069f0437e2ac50',
  bytes: 2_648_593_216,
  file: 'qwen3.5-4b.gguf',
  /**
   * Room for the prompt and the answer, in tokens. Qwen 3.5 keeps full attention on only one
   * layer in four, so a long context costs little memory.
   */
  contextTokens: 18_432,
  /**
   * Sampling for a brief: Qwen's settings for answers without thinking, kept cool so briefs
   * read alike from one day to the next. No presence penalty, since a brief repeats its format
   * on every line.
   */
  sampling: { temperature: 0.3, top_k: 20, top_p: 0.8 },
} as const;

/** Models the app used before. Their files are removed so they don't take up space. */
export const OLD_MODEL_FILES = ['gemma3-4b-q4_k_m.gguf'];

export const OLLAMA_REGISTRY = 'https://registry.ollama.ai/v2/library';

/** Where the model file is downloaded from. Ollama's registry redirects to its CDN. */
export const modelUrl = () => `${OLLAMA_REGISTRY}/${LOCAL_MODEL.id.split(':')[0]}/blobs/${LOCAL_MODEL.digest}`;

/** Room for the brief: grounding, up to 5 signals, 8 left out and a summary per tool, with space to spare. */
export const BRIEF_TOKENS = 3_000;

/**
 * The most the model may think before it writes. Small models can go round in circles, so it's
 * stopped here and told to write with what it has.
 */
export const THINK_TOKENS = 1_200;
/** Looser than the brief's, as Qwen advises for thinking: kept cool, it repeats itself. */
export const THINK_TEMPERATURE = 0.6;

/** "2499012288" reads as "2.5 GB". */
export const gigabytes = (bytes: number) => `${(bytes / 1_000_000_000).toFixed(1)} GB`;
export const megabytes = (bytes: number) => `${Math.round(bytes / 1_000_000)} MB`;

/**
 * The thinking's first words, written for the model. Left to start by itself, it spends most of its
 * room repeating the rules and then goes round in circles, so this sends it straight to the items.
 */
export const THINK_OPENING = `I know the rules, so I go straight to the items in source_data. One short line each: the item, the goal or deliverable it helps or "none", whether an update says it is already finished, and its score. Finished items and items that help no goal score under 60. I judge each item once, then stop.

1.`;

/**
 * Qwen's chat format, ChatML, with the answer opened inside a think block: the model weighs the
 * day there first. `endThinking` then closes the block, and the brief follows it. With thinking off
 * the block is already closed and empty, which is how Qwen's own template does it.
 */
export const CHAT_STOP = '<|im_end|>';
export const THINK_STOP = '</think>';
export function chatPrompt(system: string, user: string, think = true): string {
  return `<|im_start|>system\n${system.trim()}${CHAT_STOP}\n<|im_start|>user\n${user.trim()}${CHAT_STOP}\n<|im_start|>assistant\n${think ? `<think>\n${THINK_OPENING}` : `<think>\n\n${THINK_STOP}\n\n`}`;
}
/** What goes after `chatPrompt` so the brief comes next. `cut` is true when the thinking ran out of room. */
export const endThinking = (thought: string, cut: boolean) => `${thought}${cut ? '\n\nThat is enough to go on. I will write the brief now.' : ''}\n${THINK_STOP}\n\n`;
