import { requireOptionalNativeModule, type EventSubscription } from 'expo';

/** The native side, in ios/OSPhononModule.swift. Only on iOS builds that include it. */
interface PhononNative {
  isInstalled(): boolean;
  install(zipPath: string): Promise<void>;
  remove(): Promise<void>;
  speak(id: string, text: string, voice: string): Promise<void>;
  stop(): Promise<void>;
  addListener(event: 'onEnd', listener: (e: { id: string; error?: string }) => void): EventSubscription;
}

export const Phonon = requireOptionalNativeModule<PhononNative>('OSPhonon');
