import * as MailComposer from 'expo-mail-composer';
import { Platform } from 'react-native';
import { draftMessage, draftSubject, type Commitment } from './core/commit';

/** True when the Mail app has an account to send from. iPhone only: Android can't say what was sent. */
export const canEmail = async (): Promise<boolean> => Platform.OS === 'ios' && (await MailComposer.isAvailableAsync().catch(() => false));

/** Opens an email with the draft in it, for the user to address and send. True only when Mail says it was sent. */
export async function emailDraft(c: Commitment): Promise<boolean> {
  const { status } = await MailComposer.composeAsync({ subject: draftSubject(c), body: draftMessage(c) });
  return status === MailComposer.MailComposerStatus.SENT;
}
