/**
 * What the Today page shows, worked out apart from how it's drawn: signal against noise for the
 * tools selected now, all together or one at a time.
 */

import type { Source } from './api';
import { TOOLKITS } from './core/collectors';
import type { NoiseItem, ParsedBrief, Priority } from './parseBrief';

export interface ToolRow {
  slug: string;
  name: string;
  signals: number;
  noise: number;
  /** Why it wasn't read, or null when it was. */
  problem: string | null;
  /** A sentence or two about what it added up to. */
  summary: string | null;
}

export interface SignalNoise {
  /** The selected tools this brief covered, in the order they were read. */
  tools: ToolRow[];
  signals: Priority[];
  noise: NoiseItem[];
  /** Counts for All, whichever tool is shown. */
  total: { signals: number; noise: number };
}

const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// A slipping model may write the tool as <Gmail> or [gmail]: it's still Gmail.
const SLUGS = new Map(TOOLKITS.map((t) => [words(t.name), t.slug]));
const NAMES = new Map(TOOLKITS.map((t) => [t.slug, t.name]));

const PROBLEM: Record<string, string> = {
  rate_limited: 'rate limited',
  error: "couldn't be read",
  not_connected: 'not connected',
  no_cache: 'not read',
};

/** The first few of an older brief's items, which it kept instead of a summary. */
const OLD_ITEMS_SHOWN = 5;

const summaryOf = (s: Source): string | null => {
  if (s.summary !== undefined) return s.summary || null;
  const items = (s.contents ?? []).slice(0, OLD_ITEMS_SHOWN);
  const more = s.items - items.length;
  return items.length ? `${items.join('; ')}${more > 0 ? `; and ${more} more` : ''}` : null;
};

/**
 * Splits a brief into signal and noise for the tools selected now. A tool deselected since the
 * brief was written is left out with everything it brought, and an item whose tool isn't one OS
 * knows shows only with all of them. `only` narrows it to one tool.
 */
export function signalNoise(parsed: Pick<ParsedBrief, 'priorities' | 'noise'>, sources: Source[], selected: string[], only: string | null): SignalNoise {
  const tools = new Map<string, ToolRow>();
  for (const s of sources) {
    if (!selected.includes(s.toolkit)) continue;
    tools.set(s.toolkit, { slug: s.toolkit, name: s.name, signals: 0, noise: 0, problem: PROBLEM[s.status] ? s.detail ? `${PROBLEM[s.status]}: ${s.detail}` : PROBLEM[s.status]! : null, summary: summaryOf(s) });
  }
  const slugOf = (source: string | null) => (source ? SLUGS.get(words(source)) ?? null : null);
  const take = <T extends { source: string | null }>(items: T[], key: 'signals' | 'noise'): T[] => items.flatMap((item) => {
    const slug = slugOf(item.source);
    if (!slug) return [item];
    if (!selected.includes(slug)) return [];
    const name = NAMES.get(slug)!;
    if (!tools.has(slug)) tools.set(slug, { slug, name, signals: 0, noise: 0, problem: null, summary: null });
    tools.get(slug)![key] += 1;
    return [{ ...item, source: name }];
  });
  const signals = take(parsed.priorities, 'signals');
  const noise = take(parsed.noise, 'noise');
  const shown = <T extends { source: string | null }>(items: T[]) => (only ? items.filter((i) => slugOf(i.source) === only) : items);
  return { tools: [...tools.values()], signals: shown(signals), noise: shown(noise), total: { signals: signals.length, noise: noise.length } };
}

/** Sections the page doesn't show: what the model reasons from or hands on, and what older briefs had. */
const OFF_SCREEN = /^#{1,6}\s*(?:\d+\.\s*)?(?:Grounding|Focus|Day Plan|Goal Progress|Note for Next Brief)\s*$[\s\S]*?(?=^#{1,6}\s|(?![\s\S]))/gim;

/** The parts of a brief the page shows, which are the parts worth reading aloud. */
export const onScreen = (markdown: string) => markdown.replace(OFF_SCREEN, '');
