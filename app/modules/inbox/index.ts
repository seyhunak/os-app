import { requireOptionalNativeModule, type EventSubscription } from 'expo';

export interface Inbox {
  /** Updates said to Siri or sent by a shortcut, oldest first, with when. */
  updates: Array<{ text: string; at: string }>;
  /** Whether a brief was asked for. */
  brief: boolean;
}

/** The native side, in ios/OSInboxModule.swift. Only on iOS builds that include it. */
interface InboxNative {
  /** Everything waiting, which is removed as it's taken. */
  take(): Inbox;
  addListener(event: 'onChange', listener: () => void): EventSubscription;
}

export const OSInbox = requireOptionalNativeModule<InboxNative>('OSInbox');
