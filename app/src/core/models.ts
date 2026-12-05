/**
 * The model that writes every brief, run on this phone with llama.cpp. It's downloaded once from
 * Ollama's registry, as the same GGUF file `ollama pull gemma3:4b` fetches, so nothing is sent to
 * any AI service and there's no key or account to pay for.
 */
export const LOCAL_MODEL = {
  /** Ollama's name for it. */
  id: 'gemma3:4b',
  name: 'Gemma 3 4B',
  /** The model layer of Ollama's `gemma3:4b` manifest: Q4_K_M weights, text only. */
  digest: 'sha256:f06e91e18fc74295d0c781bf91622508c75655e2c18ed869d52447ffe1e667e1',
  bytes: 2_499_012_288,
  file: 'gemma3-4b-q4_k_m.gguf',
  /**
   * Room for the prompt and the answer, in tokens. Gemma 3 uses sliding-window attention on most
   * layers, so a long context costs little memory.
   */
  contextTokens: 16_384,
} as const;

export const OLLAMA_REGISTRY = 'https://registry.ollama.ai/v2/library';

/** Where the model file is downloaded from. Ollama's registry redirects to its CDN. */
export const modelUrl = () => `${OLLAMA_REGISTRY}/${LOCAL_MODEL.id.split(':')[0]}/blobs/${LOCAL_MODEL.digest}`;

/** Room for the brief: a full one, with grounding, a 16-block day plan and every item scored, runs past 3,000. */
export const BRIEF_TOKENS = 4_500;

/** "2499012288" reads as "2.5 GB". */
export const gigabytes = (bytes: number) => `${(bytes / 1_000_000_000).toFixed(1)} GB`;
export const megabytes = (bytes: number) => `${Math.round(bytes / 1_000_000)} MB`;

/**
 * Gemma's chat format. Gemma has no system turn, so the instructions open the user turn, as
 * Ollama's own template for gemma3 does.
 */
export const GEMMA_STOP = '<end_of_turn>';
export function gemmaPrompt(system: string, user: string): string {
  return `<start_of_turn>user\n${system.trim()}\n\n${user.trim()}${GEMMA_STOP}\n<start_of_turn>model\n`;
}
