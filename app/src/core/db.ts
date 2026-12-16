import type { Commitment } from './commit';
import { addDays, weekStartOf, type Deliverable, type Goal } from './goals';
import type { PhoneSource } from './phone';

export type Kind = 'morning' | 'afternoon' | 'evening' | 'night';

/** Evening and night briefs reuse the day's data and never read your tools. */
export const neverPulls = (kind: Kind) => kind === 'evening' || kind === 'night';

export interface SourceReport {
  toolkit: string;
  name: string;
  status: 'live' | 'cache' | 'rate_limited' | 'error' | 'not_connected' | 'no_cache';
  items: number;
  detail?: string;
  /** Plain words for the status, as shown in the source table. */
  label?: string;
  /** A sentence or two about what was read. */
  summary?: string;
  /** Older briefs saved items instead of a summary. */
  contents?: string[];
}

export interface Brief {
  id: number;
  kind: Kind;
  /** 'offline' briefs came from the old server setup, written on a phone while the Mac was out of reach. */
  trigger: 'manual' | 'schedule' | 'offline';
  generator: 'ai' | 'digest';
  markdown: string;
  sources: SourceReport[];
  createdAt: string;
}

export interface LedgerEntry {
  id: number;
  text: string;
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
}

export interface CachedPull {
  status: 'ok' | 'rate_limited' | 'failed';
  items: unknown[];
  detail?: string;
  fetchedAt?: string;
}

type Row = Record<string, unknown>;
type Param = string | number | null;

/** The few SQLite calls the store makes. expo-sqlite backs it in the app, node:sqlite in tests. */
export interface Sql {
  exec(source: string): void;
  run(source: string, ...params: Param[]): { changes: number; lastInsertRowId: number };
  get(source: string, ...params: Param[]): Row | null;
  all(source: string, ...params: Param[]): Row[];
}

/** Where API keys live: the iOS Keychain or Android Keystore in the app, a Map in tests. */
export interface Secrets {
  get(key: string): string | null;
  set(key: string, value: string): void;
  delete(key: string): void;
}

const CACHE_DAYS = 7;

/** How a goal or deliverable is tied to what OS added for it in Apple's apps. */
export interface AppleLink<B> {
  appleId: string | null;
  /** What both sides held when they last agreed. */
  base: B | null;
  /** The item lost OS's marker, so it's the user's now and OS leaves it alone. */
  lost: boolean;
  /** The user added the item in Apple's app, so OS only removes it along with the goal. */
  theirs: boolean;
  /** A deliverable still open when its goal was delivered. */
  closed: boolean;
}

/** A goal's event, a deliverable's reminder, or a goal's own reminder. */
export type LinkKind = PhoneSource | 'goals';

const LINK: Record<LinkKind, { table: string; id: string; base: string; lost: string; theirs: string | null; source: PhoneSource }> = {
  calendar: { table: 'promises', id: 'apple_id', base: 'apple_base', lost: 'apple_lost', theirs: 'event_theirs', source: 'calendar' },
  reminders: { table: 'deliverables', id: 'apple_id', base: 'apple_base', lost: 'apple_lost', theirs: null, source: 'reminders' },
  goals: { table: 'promises', id: 'reminder_id', base: 'reminder_base', lost: 'reminder_lost', theirs: 'reminder_theirs', source: 'reminders' },
};
/** A goal's reminder is removed under its own name, since its event goes by the goal's uid. */
const GOAL_KEY = 'goal/';

/** Columns added to goals since they were first kept in Apple's apps. */
const GOAL_COLUMNS = {
  reminder_id: 'TEXT', reminder_base: 'TEXT', reminder_lost: 'INTEGER NOT NULL DEFAULT 0', reminder_removed: 'INTEGER NOT NULL DEFAULT 0', event_theirs: 'INTEGER NOT NULL DEFAULT 0', reminder_theirs: 'INTEGER NOT NULL DEFAULT 0',
};

/** A random name for a goal or deliverable, never reused. */
const newUid = () => Array.from({ length: 4 }, () => Math.random().toString(36).slice(2, 8).padEnd(6, '0')).join('');

export class Store {
  constructor(private readonly db: Sql, private readonly secrets: Secrets) {
    db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS pulls (
        date TEXT NOT NULL, toolkit TEXT NOT NULL, fetched_at TEXT NOT NULL,
        status TEXT NOT NULL, facts TEXT NOT NULL, detail TEXT,
        PRIMARY KEY (date, toolkit));
      CREATE TABLE IF NOT EXISTS briefs (
        id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, trigger TEXT NOT NULL,
        generator TEXT NOT NULL, markdown TEXT NOT NULL, sources TEXT NOT NULL, created_at TEXT NOT NULL,
        archived_at TEXT);
      CREATE TABLE IF NOT EXISTS ledger (
        id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS schedules (
        id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, time TEXT NOT NULL, days TEXT NOT NULL,
        timezone TEXT NOT NULL, enabled INTEGER NOT NULL, last_run_at TEXT, last_status TEXT);
      CREATE TABLE IF NOT EXISTS promises (
        id INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT NOT NULL UNIQUE, text TEXT NOT NULL,
        who TEXT, what TEXT, by_day TEXT, sent_at TEXT, delivered_at TEXT, shelved INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL, moved INTEGER NOT NULL DEFAULT 0, event_removed INTEGER NOT NULL DEFAULT 0,
        apple_id TEXT, apple_base TEXT, apple_lost INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS deliverables (
        id INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT NOT NULL UNIQUE, goal_id INTEGER NOT NULL, text TEXT NOT NULL,
        due TEXT, done_at TEXT, hidden INTEGER NOT NULL DEFAULT 0, closed INTEGER NOT NULL DEFAULT 0,
        apple_id TEXT, apple_base TEXT, apple_lost INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS deliverables_goal ON deliverables (goal_id, id);
      CREATE TABLE IF NOT EXISTS apple_removals (uid TEXT PRIMARY KEY, source TEXT NOT NULL, apple_id TEXT);
      CREATE TABLE IF NOT EXISTS apple_left (source TEXT NOT NULL, apple_id TEXT NOT NULL, PRIMARY KEY (source, apple_id));
    `);
    const has = new Set(db.all('PRAGMA table_info(promises)').map((c) => String(c.name)));
    for (const [name, type] of Object.entries(GOAL_COLUMNS)) if (!has.has(name)) db.exec(`ALTER TABLE promises ADD COLUMN ${name} ${type}`);
  }

  private hasTable(name: string): boolean {
    return this.db.get("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", name) !== null;
  }

  /**
   * Goals used to be a weekly list, and before that a weekly WOOP. Open ones from this week and
   * last become open goals, finished ones are delivered, and older unfinished ones are put aside.
   * The old tables go in the same transaction, so this happens once.
   */
  moveWeeklyGoals(now: Date): void {
    const weekly = this.hasTable('goals');
    const woops = this.hasTable('woops');
    if (!weekly && !woops) return;
    const columns = weekly ? new Set(this.db.all('PRAGMA table_info(goals)').map((c) => String(c.name))) : new Set<string>();
    const old: Row[] = weekly ? this.db.all('SELECT * FROM goals ORDER BY week_start DESC, position, id') : [];
    const weeks = new Set(old.map((g) => String(g.week_start)));
    if (woops) {
      for (const w of this.db.all('SELECT * FROM woops ORDER BY week_start DESC')) {
        if (weeks.has(String(w.week_start))) continue;
        old.push({ week_start: w.week_start, text: w.wish, done_at: w.result === 'achieved' ? w.reviewed_at ?? w.created_at : null, created_at: w.created_at });
      }
    }
    const recent = addDays(weekStartOf(now), -7);
    const seen = new Map<string, { id: number; week: string; done: boolean; has: boolean }>();
    this.transaction(() => {
      for (const g of old) {
        const key = String(g.text).toLowerCase();
        const fresh = !g.done_at && String(g.week_start) >= recent;
        const has = Boolean(columns.has('commit_by') && g.commit_who && g.commit_what && g.commit_by);
        const commitment = has ? [String(g.commit_who), String(g.commit_what), String(g.commit_by), g.commit_sent_at ? String(g.commit_sent_at) : null] : [null, null, null, null];
        // Newest week first, so a goal carried over keeps its newer copy, finished or not, with
        // whichever commitment it had.
        const newer = seen.get(key);
        if (fresh && newer && !(newer.done && newer.week === String(g.week_start))) {
          if (has && !newer.has) this.db.run('UPDATE promises SET who = ?, what = ?, by_day = ?, sent_at = ? WHERE id = ?', ...commitment, newer.id);
          continue;
        }
        const { lastInsertRowId } = this.db.run(`INSERT INTO promises (uid, text, who, what, by_day, sent_at, delivered_at, shelved, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          newUid(), String(g.text), ...commitment, g.done_at ? String(g.done_at) : null, g.done_at || fresh ? 0 : 1, String(g.created_at));
        if (!seen.has(key)) seen.set(key, { id: Number(lastInsertRowId), week: String(g.week_start), done: Boolean(g.done_at), has });
      }
      this.db.exec('DROP TABLE IF EXISTS goals; DROP TABLE IF EXISTS woops; DROP TABLE IF EXISTS woop_checkins;');
    });
  }

  getSetting(key: string): string | null {
    const row = this.db.get('SELECT value FROM settings WHERE key = ?', key);
    return row ? String(row.value) : null;
  }

  setSetting(key: string, value: string): void {
    this.db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
  }

  deleteSetting(key: string): void {
    this.db.run('DELETE FROM settings WHERE key = ?', key);
  }

  getSecret(key: string): string | null {
    return this.secrets.get(key);
  }

  setSecret(key: string, value: string): void {
    this.secrets.set(key, value);
  }

  deleteSecret(key: string): void {
    this.secrets.delete(key);
  }

  getPull(date: string, toolkit: string): CachedPull | null {
    const row = this.db.get('SELECT status, facts, detail, fetched_at FROM pulls WHERE date = ? AND toolkit = ?', date, toolkit);
    if (!row) return null;
    return {
      status: row.status as CachedPull['status'],
      items: JSON.parse(String(row.facts)),
      fetchedAt: String(row.fetched_at),
      ...(row.detail ? { detail: String(row.detail) } : {}),
    };
  }

  savePull(date: string, toolkit: string, pull: CachedPull, now = new Date()): void {
    this.db.run(`INSERT INTO pulls (date, toolkit, fetched_at, status, facts, detail) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(date, toolkit) DO UPDATE SET fetched_at = excluded.fetched_at, status = excluded.status, facts = excluded.facts, detail = excluded.detail`,
    date, toolkit, now.toISOString(), pull.status, JSON.stringify(pull.items), pull.detail ?? null);
  }

  /** Cached pulls hold email snippets, so they don't stay on the phone indefinitely. */
  pruneCache(now = new Date()): void {
    const cutoff = new Date(now.getTime() - CACHE_DAYS * 86_400_000).toISOString().slice(0, 10);
    this.db.run('DELETE FROM pulls WHERE date < ?', cutoff);
  }

  addBrief(brief: Omit<Brief, 'id' | 'createdAt'>, now = new Date()): Brief {
    const createdAt = now.toISOString();
    const result = this.db.run('INSERT INTO briefs (kind, trigger, generator, markdown, sources, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      brief.kind, brief.trigger, brief.generator, brief.markdown, JSON.stringify(brief.sources), createdAt);
    return { ...brief, id: result.lastInsertRowId, createdAt };
  }

  listBriefs(limit = 30): Brief[] {
    return this.db.all('SELECT * FROM briefs WHERE archived_at IS NULL ORDER BY created_at DESC, id DESC LIMIT ?', limit).map(toBrief);
  }

  /** Hides these briefs from every list. Unknown or already archived ids are skipped. */
  archiveBriefs(ids: number[], now = new Date()): number {
    return ids.reduce((count, id) => count + this.db.run('UPDATE briefs SET archived_at = ? WHERE id = ? AND archived_at IS NULL', now.toISOString(), id).changes, 0);
  }

  getBrief(id: number): Brief | null {
    const row = this.db.get('SELECT * FROM briefs WHERE id = ? AND archived_at IS NULL', id);
    return row ? toBrief(row) : null;
  }

  latestBrief(): Brief | null {
    return this.listBriefs(1)[0] ?? null;
  }

  /** Append-only: entries are never edited or removed. */
  addLedgerEntry(text: string, createdAt = new Date().toISOString()): LedgerEntry {
    const result = this.db.run('INSERT INTO ledger (text, created_at) VALUES (?, ?)', text, createdAt);
    return { id: result.lastInsertRowId, text, createdAt };
  }

  /** Newest first. */
  listLedger(limit = 30, since?: string): LedgerEntry[] {
    return this.db.all('SELECT * FROM ledger WHERE created_at >= ? ORDER BY created_at DESC, id DESC LIMIT ?', since ?? '', limit)
      .map((row) => ({ id: Number(row.id), text: String(row.text), createdAt: String(row.created_at) }));
  }

  listSchedules(): Schedule[] {
    return this.db.all('SELECT * FROM schedules ORDER BY time, id').map(toSchedule);
  }

  getSchedule(id: number): Schedule | null {
    const row = this.db.get('SELECT * FROM schedules WHERE id = ?', id);
    return row ? toSchedule(row) : null;
  }

  addSchedule(s: Pick<Schedule, 'kind' | 'time' | 'days' | 'timezone' | 'enabled'>): Schedule {
    const result = this.db.run('INSERT INTO schedules (kind, time, days, timezone, enabled) VALUES (?, ?, ?, ?, ?)',
      s.kind, s.time, JSON.stringify(s.days), s.timezone, s.enabled ? 1 : 0);
    return this.getSchedule(result.lastInsertRowId)!;
  }

  updateSchedule(id: number, s: Pick<Schedule, 'kind' | 'time' | 'days' | 'timezone' | 'enabled'>): Schedule | null {
    this.db.run('UPDATE schedules SET kind = ?, time = ?, days = ?, timezone = ?, enabled = ? WHERE id = ?',
      s.kind, s.time, JSON.stringify(s.days), s.timezone, s.enabled ? 1 : 0, id);
    return this.getSchedule(id);
  }

  deleteSchedule(id: number): boolean {
    return this.db.run('DELETE FROM schedules WHERE id = ?', id).changes > 0;
  }

  recordScheduleRun(id: number, status: string, now = new Date()): void {
    this.db.run('UPDATE schedules SET last_run_at = ?, last_status = ? WHERE id = ?', now.toISOString(), status, id);
  }

  // ——— Goals ———————————————————————————————————————————————————————————

  private goalsWhere(where: string, ...params: Param[]): Goal[] {
    return this.db.all(`SELECT * FROM promises WHERE ${where}`, ...params).map((row) => toGoal(row,
      this.db.all('SELECT * FROM deliverables WHERE goal_id = ? ORDER BY id', Number(row.id)).map(toDeliverable)));
  }

  /** Soonest deadline first, then the ones no one is expecting. */
  openGoals(): Goal[] {
    return this.goalsWhere('delivered_at IS NULL AND shelved = 0 ORDER BY by_day IS NULL, by_day, id');
  }

  /** Newest first. */
  deliveredGoals(): Goal[] {
    return this.goalsWhere('delivered_at IS NOT NULL ORDER BY delivered_at DESC, id DESC');
  }

  earlierGoals(): Goal[] {
    return this.goalsWhere('delivered_at IS NULL AND shelved = 1 ORDER BY id');
  }

  getGoal(id: number): Goal | null {
    return this.goalsWhere('id = ?', id)[0] ?? null;
  }

  addGoal(g: Pick<Goal, 'text' | 'commitment'> & Partial<Pick<Goal, 'day'>>, now = new Date()): Goal {
    const c = g.commitment;
    const result = this.db.run('INSERT INTO promises (uid, text, who, what, by_day, sent_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      newUid(), g.text, c?.who ?? null, c?.what ?? null, c?.by ?? g.day ?? null, c?.sentAt ?? null, now.toISOString());
    return this.getGoal(result.lastInsertRowId)!;
  }

  updateGoal(id: number, g: Pick<Goal, 'text' | 'commitment' | 'movedInCalendar'> & Partial<Pick<Goal, 'day'>>): void {
    const c = g.commitment;
    this.db.run('UPDATE promises SET text = ?, who = ?, what = ?, by_day = ?, sent_at = ?, moved = ? WHERE id = ?',
      g.text, c?.who ?? null, c?.what ?? null, c?.by ?? g.day ?? null, c?.sentAt ?? null, g.movedInCalendar ? 1 : 0, id);
  }

  /** Finishes a goal or opens it again. Deliverables still open stay so, and are remembered as closed with it. */
  setDelivered(id: number, at: string | null): void {
    this.transaction(() => {
      this.db.run('UPDATE promises SET delivered_at = ?, shelved = 0 WHERE id = ?', at, id);
      if (at) this.db.run('UPDATE deliverables SET closed = 1 WHERE goal_id = ? AND done_at IS NULL AND hidden = 0', id);
    });
  }

  setEventRemoved(id: number, removed: boolean): void {
    this.db.run('UPDATE promises SET event_removed = ? WHERE id = ?', removed ? 1 : 0, id);
  }

  setReminderRemoved(id: number, removed: boolean): void {
    this.db.run('UPDATE promises SET reminder_removed = ? WHERE id = ?', removed ? 1 : 0, id);
  }

  /** Deletes a goal and what it needed. What OS added to Apple's apps for them is left to the next sync. */
  deleteGoal(id: number): void {
    this.transaction(() => {
      for (const d of this.db.all('SELECT id FROM deliverables WHERE goal_id = ?', id)) this.dropDeliverable(Number(d.id));
      this.db.run("INSERT OR REPLACE INTO apple_removals (uid, source, apple_id) SELECT uid, 'calendar', apple_id FROM promises WHERE id = ? AND apple_lost = 0", id);
      this.db.run(`INSERT OR REPLACE INTO apple_removals (uid, source, apple_id) SELECT '${GOAL_KEY}' || uid, 'goals', reminder_id FROM promises WHERE id = ? AND reminder_lost = 0`, id);
      this.db.run('DELETE FROM promises WHERE id = ?', id);
    });
  }

  getDeliverable(id: number): Deliverable | null {
    const row = this.db.get('SELECT * FROM deliverables WHERE id = ?', id);
    return row ? toDeliverable(row) : null;
  }

  addDeliverable(goalId: number, text: string, due: string | null): void {
    this.db.run('INSERT INTO deliverables (uid, goal_id, text, due) VALUES (?, ?, ?, ?)', newUid(), goalId, text, due);
  }

  updateDeliverable(id: number, d: Partial<Pick<Deliverable, 'text' | 'due' | 'doneAt' | 'hidden'>>): void {
    const before = this.getDeliverable(id);
    if (!before) return;
    const next = { ...before, ...d };
    this.db.run('UPDATE deliverables SET text = ?, due = ?, done_at = ?, hidden = ? WHERE id = ?', next.text, next.due, next.doneAt, next.hidden ? 1 : 0, id);
  }

  deleteDeliverable(id: number): void {
    this.transaction(() => this.dropDeliverable(id));
  }

  private dropDeliverable(id: number): void {
    this.db.run("INSERT OR REPLACE INTO apple_removals (uid, source, apple_id) SELECT uid, 'reminders', apple_id FROM deliverables WHERE id = ? AND apple_lost = 0", id);
    this.db.run('DELETE FROM deliverables WHERE id = ?', id);
  }

  // ——— What OS added to Apple Calendar and Reminders ———————————————————

  /** How a goal or deliverable is tied to its event or reminder. Null once it's deleted. */
  getLink<B>(kind: LinkKind, id: number): AppleLink<B> | null {
    const at = LINK[kind];
    const row = this.db.get(`SELECT * FROM ${at.table} WHERE id = ?`, id);
    return row ? {
      appleId: (row[at.id] as string | null) ?? null,
      base: row[at.base] ? JSON.parse(String(row[at.base])) as B : null,
      lost: row[at.lost] === 1,
      theirs: at.theirs !== null && row[at.theirs] === 1,
      closed: row.closed === 1,
    } : null;
  }

  /** False when the goal or deliverable is gone. */
  saveLink<B>(kind: LinkKind, id: number, link: Partial<AppleLink<B>>): boolean {
    const before = this.getLink<B>(kind, id);
    if (!before) return false;
    const next = { ...before, ...link };
    const base = next.base ? JSON.stringify(next.base) : null;
    const at = LINK[kind];
    this.db.run(`UPDATE ${at.table} SET ${at.id} = ?, ${at.base} = ?, ${at.lost} = ? WHERE id = ?`, next.appleId, base, next.lost ? 1 : 0, id);
    if (at.theirs) this.db.run(`UPDATE ${at.table} SET ${at.theirs} = ? WHERE id = ?`, next.theirs ? 1 : 0, id);
    if (kind === 'reminders') this.db.run('UPDATE deliverables SET closed = ? WHERE id = ?', next.closed ? 1 : 0, id);
    if (next.lost && next.appleId) this.leaveAlone(at.source, next.appleId);
    return true;
  }

  /** Forgets what OS added. The user's own items stayed, and so does what OS knows of them. */
  clearLinks(source: PhoneSource): void {
    for (const [kind, at] of Object.entries(LINK)) {
      if (at.source !== source) continue;
      this.db.run(`UPDATE ${at.table} SET ${at.id} = NULL, ${at.base} = NULL, ${at.lost} = 0${at.theirs ? ` WHERE ${at.theirs} = 0` : ''}`);
      this.db.run('DELETE FROM apple_removals WHERE source = ?', kind);
    }
  }

  /** `key` is what `removalDone` takes. */
  listRemovals(kind: LinkKind): Array<{ key: string; uid: string; appleId: string | null }> {
    return this.db.all('SELECT * FROM apple_removals WHERE source = ?', kind).map((r) => {
      const key = String(r.uid);
      return { key, uid: kind === 'goals' ? key.slice(GOAL_KEY.length) : key, appleId: (r.apple_id as string | null) ?? null };
    });
  }

  removalDone(key: string): void {
    this.db.run('DELETE FROM apple_removals WHERE uid = ?', key);
  }

  /** Remembers an item that lost OS's marker, so it isn't taken for a new one. */
  leaveAlone(source: PhoneSource, appleId: string): void {
    this.db.run('INSERT OR IGNORE INTO apple_left (source, apple_id) VALUES (?, ?)', source, appleId);
  }

  /** Every item in Apple's app that OS already knows: tied to something, or left alone. */
  knownAppleIds(source: PhoneSource): Set<string> {
    const rows = this.db.all('SELECT apple_id FROM apple_left WHERE source = ?', source);
    for (const at of Object.values(LINK)) if (at.source === source) rows.push(...this.db.all(`SELECT ${at.id} AS apple_id FROM ${at.table} WHERE ${at.id} IS NOT NULL`));
    return new Set(rows.map((r) => String(r.apple_id)));
  }

  /** Copies a brief over from the old server setup, keeping its original time. */
  importBrief(brief: Omit<Brief, 'id'>): void {
    this.db.run('INSERT INTO briefs (kind, trigger, generator, markdown, sources, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      brief.kind, brief.trigger, brief.generator, brief.markdown, JSON.stringify(brief.sources), brief.createdAt);
  }

  /** Removes everything OS keeps on this phone: every table's rows and both keys. */
  eraseAll(): void {
    this.db.exec('DELETE FROM settings; DELETE FROM pulls; DELETE FROM briefs; DELETE FROM ledger; DELETE FROM schedules; DELETE FROM promises; DELETE FROM deliverables; DELETE FROM apple_removals; DELETE FROM apple_left;');
    this.secrets.delete('composio');
    this.secrets.delete('openrouter');
    // Erasing means starting over, not importing the old copy again.
    this.setSetting('migrated_from_server', new Date().toISOString());
  }

  /** Runs `fn` as one transaction, so an import either lands whole or not at all. */
  transaction(fn: () => void): void {
    this.db.exec('BEGIN');
    try {
      fn();
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}

function toBrief(row: Row): Brief {
  return {
    id: Number(row.id),
    kind: row.kind as Kind,
    trigger: row.trigger as Brief['trigger'],
    generator: row.generator as Brief['generator'],
    markdown: String(row.markdown),
    sources: JSON.parse(String(row.sources)),
    createdAt: String(row.created_at),
  };
}

function toSchedule(row: Row): Schedule {
  return {
    id: Number(row.id),
    kind: row.kind as Kind,
    time: String(row.time),
    days: JSON.parse(String(row.days)),
    timezone: String(row.timezone),
    enabled: row.enabled === 1,
    lastRunAt: (row.last_run_at as string | null) ?? null,
    lastStatus: (row.last_status as string | null) ?? null,
  };
}

function toGoal(row: Row, deliverables: Deliverable[]): Goal {
  return {
    id: Number(row.id),
    uid: String(row.uid),
    text: String(row.text),
    commitment: row.who && row.what && row.by_day
      ? { who: String(row.who), what: String(row.what), by: String(row.by_day), sentAt: (row.sent_at as string | null) ?? null } satisfies Commitment
      : null,
    day: (row.by_day as string | null) ?? null,
    deliverables,
    deliveredAt: (row.delivered_at as string | null) ?? null,
    shelved: row.shelved === 1,
    createdAt: String(row.created_at),
    movedInCalendar: row.moved === 1,
    event: row.event_removed === 1 ? 'removed' : 'ok',
    reminder: row.reminder_removed === 1 ? 'removed' : 'ok',
  };
}

function toDeliverable(row: Row): Deliverable {
  return {
    id: Number(row.id),
    uid: String(row.uid),
    goalId: Number(row.goal_id),
    text: String(row.text),
    due: (row.due as string | null) ?? null,
    doneAt: (row.done_at as string | null) ?? null,
    hidden: row.hidden === 1,
  };
}
