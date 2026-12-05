import { Directory, File, Paths } from 'expo-file-system';
import { initLlama, type LlamaContext } from 'llama.rn';
import type { LocalModel } from './core/compose';
import { gigabytes, LOCAL_MODEL, modelUrl, OLD_MODEL_FILES } from './core/models';

/**
 * The phone's side of the model: its GGUF file on disk, and llama.cpp running it on the GPU. It's
 * downloaded once from Ollama's registry, and nothing it reads or writes leaves the phone.
 */

const modelDir = () => new Directory(Paths.document, 'models');
const modelFile = () => new File(modelDir(), LOCAL_MODEL.file);

/** The model counts as downloaded only when every byte is there. */
export function hasLocalModel(): boolean {
  try {
    const file = modelFile();
    return file.exists && file.size === LOCAL_MODEL.bytes;
  } catch {
    return false;
  }
}

/** Space the download needs, with a little to spare. */
const NEEDED_BYTES = LOCAL_MODEL.bytes + 300_000_000;

/**
 * Downloads the model from Ollama's registry. It lands in a .part file and is moved into place
 * only once every byte is there, so a cut-off download is never loaded.
 */
/** Removes the files of models the app no longer uses, such as Gemma 3 4B, to give their space back. */
function removeOldModels() {
  for (const name of OLD_MODEL_FILES) {
    for (const file of [new File(modelDir(), name), new File(modelDir(), `${name}.part`)]) {
      try {
        if (file.exists) file.delete();
      } catch {
        // Tried again on the next download.
      }
    }
  }
}

export async function downloadLocalModel(onProgress?: (fraction: number) => void): Promise<void> {
  removeOldModels();
  const free = Paths.availableDiskSpace;
  if (free > 0 && free < NEEDED_BYTES) {
    throw new Error(`${LOCAL_MODEL.name} needs ${gigabytes(NEEDED_BYTES)} free, and this phone has ${gigabytes(free)}.`);
  }
  const dir = modelDir();
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  const part = new File(dir, `${LOCAL_MODEL.file}.part`);
  if (part.exists) part.delete();
  await File.downloadFileAsync(modelUrl(), part, {
    idempotent: true,
    onProgress: ({ bytesWritten, totalBytes }) => onProgress?.(bytesWritten / (totalBytes > 0 ? totalBytes : LOCAL_MODEL.bytes)),
  });
  if (part.size !== LOCAL_MODEL.bytes) {
    part.delete();
    throw new Error(`The ${LOCAL_MODEL.name} download was incomplete. Try again on a steadier connection.`);
  }
  const target = modelFile();
  if (target.exists) target.delete();
  part.move(target);
}

export async function deleteLocalModel(): Promise<void> {
  await release();
  for (const file of [modelFile(), new File(modelDir(), `${LOCAL_MODEL.file}.part`)]) if (file.exists) file.delete();
  removeOldModels();
}

let loaded: Promise<LlamaContext> | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
/** The model takes about 3 GB while loaded, so it's let go a few minutes after its last use. */
const IDLE_MS = 3 * 60_000;

async function release() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  const previous = loaded;
  loaded = null;
  await previous?.then((c) => c.release()).catch(() => undefined);
}

function context(): Promise<LlamaContext> {
  if (!loaded) {
    loaded = initLlama({
      model: modelFile().uri,
      n_ctx: LOCAL_MODEL.contextTokens,
      n_batch: 512,
      n_gpu_layers: 99,
      flash_attn_type: 'auto',
      use_mlock: false,
    });
    loaded.catch(() => { loaded = null; });
  }
  return loaded;
}

/** The model on this phone, or null until it's downloaded. */
export function localModel(): LocalModel | null {
  if (!hasLocalModel()) return null;
  return {
    async complete({ prompt, maxTokens, stop, temperature, onText }) {
      if (idleTimer) clearTimeout(idleTimer);
      try {
        const llama = await context();
        let text = '';
        // Each token as it's written, so the brief shows up while it's being written.
        const onToken = onText ? ({ token }: { token: string }) => {
          text += token;
          try {
            onText(text);
          } catch {
            // The preview is a nicety; it never stops a brief.
          }
        } : undefined;
        const { top_k, top_p } = LOCAL_MODEL.sampling;
        const result = await llama.completion({ prompt, n_predict: maxTokens, stop, temperature, top_k, top_p }, onToken);
        return { text: result.text, finish: result.stopped_limit ? 'length' : 'stop' };
      } finally {
        idleTimer = setTimeout(() => void release(), IDLE_MS);
      }
    },
    async warm() {
      if (idleTimer) clearTimeout(idleTimer);
      try {
        await context();
      } finally {
        idleTimer = setTimeout(() => void release(), IDLE_MS);
      }
    },
  };
}

/**
 * One download at a time, shared by Settings and onboarding, so leaving a screen doesn't lose it.
 * `progress` is a fraction while downloading and null otherwise.
 */
type DownloadState = { progress: number | null; error: string | null };
let download: DownloadState = { progress: null, error: null };
let running: Promise<void> | null = null;
const listeners = new Set<(state: DownloadState) => void>();
const publish = (next: DownloadState) => { download = next; listeners.forEach((l) => l(download)); };

export function subscribeDownload(listener: (state: DownloadState) => void): () => void {
  listeners.add(listener);
  listener(download);
  return () => { listeners.delete(listener); };
}

export function startDownload(): Promise<void> {
  running ??= (async () => {
    publish({ progress: 0, error: null });
    let last = 0;
    try {
      await downloadLocalModel((f) => {
        // A 2.5 GB download reports often; a tenth of a percent is plenty for the screen.
        if (f - last >= 0.001 || f >= 1) { last = f; publish({ progress: f, error: null }); }
      });
      publish({ progress: null, error: null });
    } catch (e) {
      publish({ progress: null, error: e instanceof Error ? e.message : 'The download failed' });
    } finally {
      running = null;
    }
  })();
  return running;
}
