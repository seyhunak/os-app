import { File, Paths } from 'expo-file-system';
import { Phonon } from '../modules/phonon';
import { PHONON_MODEL, type PhononVoice } from './core/voice';

/** The phone's side of voice: Phonon's model on disk, and Phonon reading aloud. */

export interface Playback {
  stop(): void;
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
