import type { Os, VoiceSettings } from './core/os';

export type Kind = 'morning' | 'afternoon' | 'evening' | 'night';

export interface Status {
  composio: 'saved' | null;
  composioHint: string | null;
  /** The model that writes briefs, on this phone, and whether it's downloaded. */
  model: { id: string; name: string; bytes: number; installed: boolean };
  /** Whether it thinks before it writes a brief. */
  thinking: boolean;
  timezone: string | null;
  /** Who reads a brief aloud. */
  voice?: VoiceSettings;
  selectedToolkits: string[];
  hasBriefs: boolean;
  hasSchedules: boolean;
  /** Whether tools may be read while the app is closed. */
  backgroundRefresh?: boolean;
}

export interface Toolkit {
  slug: string;
  name: string;
  category: string;
  description: string;
  noAuth: boolean;
  /** Read on this phone, such as Apple Calendar, once the phone allows it. Composio isn't involved. */
  onPhone: boolean;
  /** For a tool on the phone: whether OS may read it, or must ask, or the user must allow it in Settings. */
  access?: 'granted' | 'denied' | 'undetermined';
  selected: boolean;
  accounts: number;
}

export interface Source {
  toolkit: string;
  name: string;
  status: string;
  items: number;
  detail?: string;
  label?: string;
  /** A sentence or two about what was read. */
  summary?: string;
  /** Older briefs saved items instead of a summary. */
  contents?: string[];
}

export interface Brief {
  id: number;
  kind: Kind;
  /** 'offline': written on the phone while the old Mac server was out of reach. */
  trigger: 'manual' | 'schedule' | 'offline';
  generator: 'ai' | 'digest';
  markdown: string;
  sources: Source[];
  createdAt: string;
}

export interface Schedule {
  id: number;
  kind: Kind;
  time: string;
  days: number[];
  timezone: string;
  enabled: boolean;
  lastRunAt: string | null;
  lastStatus: string | null;
  nextRun: string | null;
}

export interface LedgerEntry {
  id: number;
  text: string;
  createdAt: string;
}

export type ScheduleInput = Pick<Schedule, 'kind' | 'time' | 'days' | 'timezone' | 'enabled'>;

/** Everything the app does, run on this phone. */
export type Api = Os;

export function deviceTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/** Where Composio's docs say to get a key: Settings, then Project Settings, then API Keys. */
export const COMPOSIO_URL = 'https://composio.dev';
