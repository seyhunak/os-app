import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { Directory, File, Paths } from 'expo-file-system';
import * as DeviceSpeech from 'expo-speech';
import { initWhisper, type WhisperContext } from 'whisper.rn/index';
import { Phonon } from '../modules/phonon';
import { cleanTranscript, PHONON_MODEL, WHISPER_MODELS, whisperModelUrl, type PhononVoice, type VoiceLanguage, type WhisperModel } from './core/voice';

/**
 * The phone's side of voice: Whisper models on disk, Whisper itself, and playing speech. Whisper
 * runs here, so what you say is never sent anywhere.
 */

const modelDir = () => new Directory(Paths.document, 'whisper');
const modelFile = (model: WhisperModel) => new File(modelDir(), WHISPER_MODELS[model].file);

/** A model counts as downloaded only when it's all there. */
export function hasModel(model: WhisperModel): boolean {
  try {
    const file = modelFile(model);
    return file.exists && file.size === WHISPER_MODELS[model].bytes;
  } catch {
    return false;
  }
}

/**
 * Downloads a Whisper model from Hugging Face. It lands in a .part file first and is moved into
 * place only once every byte is there, so a cut-off download is never loaded.
 */
export async function downloadModel(model: WhisperModel, onProgress?: (fraction: number) => void): Promise<void> {
  const dir = modelDir();
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  const { file, bytes } = WHISPER_MODELS[model];
  const part = new File(dir, `${file}.part`);
  if (part.exists) part.delete();
  await File.downloadFileAsync(whisperModelUrl(model), part, {
    idempotent: true,
    onProgress: ({ bytesWritten, totalBytes }) => onProgress?.(bytesWritten / (totalBytes > 0 ? totalBytes : bytes)),
  });
  if (part.size !== bytes) {
    part.delete();
    throw new Error('The speech model download was incomplete. Try again on a steadier connection.');
  }
  const target = modelFile(model);
  if (target.exists) target.delete();
  await part.move(target);
}

export async function deleteModel(model: WhisperModel): Promise<void> {
  if (loaded?.model === model) await releaseWhisper();
  const file = modelFile(model);
  if (file.exists) file.delete();
}

let loaded: { model: WhisperModel; context: Promise<WhisperContext> } | null = null;

async function releaseWhisper() {
  const previous = loaded;
  loaded = null;
  await previous?.context.then((c) => c.release()).catch(() => undefined);
}

/** One Whisper context at a time, kept loaded between dictations, since loading takes a second. */
async function whisper(model: WhisperModel): Promise<WhisperContext> {
  if (loaded?.model !== model) {
    await releaseWhisper();
    const context = initWhisper({ filePath: modelFile(model).uri });
    loaded = { model, context };
    context.catch(() => { if (loaded?.context === context) loaded = null; });
  }
  return loaded.context;
}

/** Turns 16 kHz mono 16-bit PCM into text, on this phone. */
export async function transcribe(pcm: ArrayBuffer, model: WhisperModel, language: VoiceLanguage): Promise<string> {
  if (!hasModel(model)) throw new Error('Download the speech model in Settings first');
  const context = await whisper(model);
  const { promise } = context.transcribeData(pcm, { language, maxLen: 0, temperature: 0 });
  const { result } = await promise;
  return cleanTranscript(result);
}

/** Lets the mic run, and keeps playback audible with the ringer off. */
export async function prepareAudio(recording: boolean): Promise<void> {
  await setAudioModeAsync({ allowsRecording: recording, playsInSilentMode: true }).catch(() => undefined);
}

export interface Playback {
  stop(): void;
}

/** Plays MP3 bytes from a free voice. `onEnd` runs when it finishes or is stopped. */
export async function playAudio(audio: ArrayBuffer, onEnd: () => void): Promise<Playback> {
  await prepareAudio(false);
  const file = new File(Paths.cache, `brief-${Date.now()}.mp3`);
  await file.write(audio);
  const player: AudioPlayer = createAudioPlayer(file.uri);
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    sub.remove();
    player.remove();
    try { file.delete(); } catch { /* the cache is cleared by the system anyway */ }
    onEnd();
  };
  const sub = player.addListener('playbackStatusUpdate', (s) => { if (s.didJustFinish) end(); });
  player.play();
  return { stop: () => { player.pause(); end(); } };
}

/** Phonon needs the native module, which only the iOS build has (iOS 18 and up). */
export const phononAvailable = Phonon != null;

export function hasPhonon(): boolean {
  try {
    return Phonon?.isInstalled() ?? false;
  } catch {
    return false;
  }
}

/**
 * Downloads Phonon's model bundle and installs it. The native side checks every file against the
 * SHA-256s the bundle lists, then loads it once, which is when Core ML compiles it for this
 * phone. `onProgress` covers the download; the install after it takes a few seconds more.
 */
export async function downloadPhonon(onProgress?: (fraction: number) => void): Promise<void> {
  if (!Phonon) throw new Error('Phonon needs iOS 18 or later');
  const zip = new File(Paths.cache, 'phonon-31m-en-coreml.zip');
  if (zip.exists) zip.delete();
  await File.downloadFileAsync(PHONON_MODEL.url, zip, {
    idempotent: true,
    onProgress: ({ bytesWritten, totalBytes }) => onProgress?.(bytesWritten / (totalBytes > 0 ? totalBytes : PHONON_MODEL.bytes)),
  });
  if (zip.size !== PHONON_MODEL.bytes) {
    zip.delete();
    throw new Error('The Phonon download was incomplete. Try again on a steadier connection.');
  }
  await Phonon.install(zip.uri);
}

export async function deletePhonon(): Promise<void> {
  await Phonon?.remove();
}

/**
 * Reads text with Phonon on this phone, as it's generated. `onEnd` runs once, when the last of it
 * has played or it's stopped, with an error message if it failed partway.
 */
export async function speakWithPhonon(text: string, voice: PhononVoice, onEnd: (error?: string) => void): Promise<Playback> {
  if (!Phonon) throw new Error('Phonon needs iOS 18 or later');
  const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  let ended = false;
  const end = (error?: string) => {
    if (ended) return;
    ended = true;
    sub.remove();
    onEnd(error);
  };
  const sub = Phonon.addListener('onEnd', (e) => { if (e.id === id) end(e.error); });
  try {
    await Phonon.speak(id, text, voice);
  } catch (e) {
    ended = true;
    sub.remove();
    throw e;
  }
  return { stop: () => { void Phonon?.stop(); end(); } };
}

/** Reads text with the phone's own voice, which works offline and sends nothing anywhere. */
export function speakOnDevice(text: string, language: VoiceLanguage, onEnd: () => void): Playback {
  let ended = false;
  const end = () => { if (!ended) { ended = true; onEnd(); } };
  DeviceSpeech.speak(text, { ...(language === 'auto' ? {} : { language }), onDone: end, onStopped: end, onError: end });
  return { stop: () => { void DeviceSpeech.stop(); end(); } };
}
