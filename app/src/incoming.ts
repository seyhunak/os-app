import { UPDATE_LIMIT } from './core/os';

// A cut can leave half an emoji, which the database couldn't hold.
const cut = (text: string, length: number) => text.slice(0, length).replace(/[\uD800-\uDBFF]$/, '');

/** One thing another app shared: text it held, or a link. */
export interface Shared {
  value: string;
  shareType: string;
}

/**
 * What was shared, as the start of an update: the text, then the link, each once. Files and
 * pictures are left out, since an update is text. Cut to what an update can hold.
 */
export function sharedText(items: Shared[]): string {
  const parts = items.filter((i) => i.shareType === 'text' || i.shareType === 'url').map((i) => i.value.trim()).filter(Boolean);
  const text = [...new Set(parts)].join('\n');
  return text.length > UPDATE_LIMIT ? `${cut(text, UPDATE_LIMIT - 1).trimEnd()}…` : text;
}

/** A shared text added under what's already typed, so a half-written update isn't lost. */
export const withDraft = (typed: string, draft: string) => cut(typed.trim() ? `${typed.trimEnd()}\n${draft}` : draft, UPDATE_LIMIT);
