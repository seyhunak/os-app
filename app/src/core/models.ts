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
  contextTokens: 16_384,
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

/** Room for the brief: a full one, with grounding, a 16-block day plan and every item scored, runs past 3,000. */
export const BRIEF_TOKENS = 4_500;

/** "2499012288" reads as "2.5 GB". */
export const gigabytes = (bytes: number) => `${(bytes / 1_000_000_000).toFixed(1)} GB`;
export const megabytes = (bytes: number) => `${Math.round(bytes / 1_000_000)} MB`;

/**
 * Qwen's chat format, ChatML. The empty think block opening the answer is how Qwen's own chat
 * template turns thinking off, so the model writes the brief straight away.
 */
export const CHAT_STOP = '<|im_end|>';
export function chatPrompt(system: string, user: string): string {
  return `<|im_start|>system\n${system.trim()}${CHAT_STOP}\n<|im_start|>user\n${user.trim()}${CHAT_STOP}\n<|im_start|>assistant\n<think>\n\n</think>\n\n`;
}
