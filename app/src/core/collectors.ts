import { RateLimitError, type ComposioGateway, type ConnectedAccount } from './composio';
import { addedByOs, type PhoneData, type PhoneSource } from './phone';

/** How Settings groups the tools. Listed A to Z there, as are the tools inside each. Apple holds the tools read on the iPhone itself. */
export type Category = 'Apple' | 'Calendar' | 'Chat' | 'Code' | 'CRM' | 'Email' | 'Files and docs' | 'News' | 'Tasks';

interface ToolkitBase {
  slug: string;
  name: string;
  category: Category;
  description: string;
  /**
   * What a brief may use, including from a pull saved before today's limits, or across several accounts.
   * Briefs read one day only: `day` is the day the brief plans (tomorrow for a night brief), and
   * activity such as email and chat counts only from the last 24 hours.
   */
  keep?(items: unknown[], now: Date, timeZone: string, day?: DayWindow): unknown[];
  /** A sentence or two about what was read, used when the AI didn't write one. Never a list of items. */
  summarize(items: Dict[], timeZone: string): string;
}

/** A tool read through Composio. */
export interface ComposioToolkit extends ToolkitBase {
  phone?: undefined;
  noAuth?: boolean;
  /** Read-only. Returns distilled facts, never raw API responses. */
  collect(gateway: ComposioGateway, account: ConnectedAccount | null, now: Date, timeZone: string): Promise<unknown[]>;
}

/** A tool read on this phone, such as its calendars. Needs the phone's permission, not Composio. */
export interface PhoneToolkit extends ToolkitBase {
  phone: PhoneSource;
  /** Read-only. Returns distilled facts. */
  collect(phone: PhoneData, now: Date, timeZone: string): Promise<unknown[]>;
}

export type Toolkit = ComposioToolkit | PhoneToolkit;

type Dict = Record<string, unknown>;
const asDict = (v: unknown): Dict => (v && typeof v === 'object' ? (v as Dict) : {});
const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const clip = (v: unknown, max = 200): string => {
  const text = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
  return text.length > max ? `${text.slice(0, max)}…` : text;
};

const LAST_EMAILS = 5;
const MEETINGS_NAMED = 3;
const ATTENDEES_KEPT = 8;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const joinNames = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
const distinct = (values: unknown[]) => [...new Set(values.filter((v): v is string => typeof v === 'string' && v !== ''))];
const senderName = (from: unknown) => clip(from).replace(/\s*<[^>]*>\s*$/, '');

const zoneParts = (at: Date, timeZone: string) => Object.fromEntries(new Intl.DateTimeFormat('en-US', {
  timeZone, hourCycle: 'h23', weekday: 'short', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
}).formatToParts(at).map((p) => [p.type, p.value]));

/** The moment a local day starts in this timezone: today's midnight, or `days` days later. */
export function startOfDay(now: Date, timeZone: string, days = 0): Date {
  const today = zoneParts(now, timeZone);
  const midnightUtc = Date.UTC(Number(today.year), Number(today.month) - 1, Number(today.day) + days);
  const there = zoneParts(new Date(midnightUtc), timeZone);
  const offset = Date.UTC(Number(there.year), Number(there.month) - 1, Number(there.day), Number(there.hour), Number(there.minute), Number(there.second)) - midnightUtc;
  return new Date(midnightUtc - offset);
}

/** The moment next Monday starts in this timezone, which is where "this week" ends. */
export function endOfWeek(now: Date, timeZone: string): Date {
  const daysLeft = 7 - ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(zoneParts(now, timeZone).weekday!);
  return startOfDay(now, timeZone, daysLeft);
}

/** One local day, from its midnight to the next, and its date as YYYY-MM-DD. */
export interface DayWindow {
  start: Date;
  end: Date;
  date: string;
}

const isoDay = (at: Date, timeZone: string) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);

/** Today, or `days` days from today, in this timezone. */
export function dayWindow(now: Date, timeZone: string, days = 0): DayWindow {
  const start = startOfDay(now, timeZone, days);
  return { start, end: startOfDay(now, timeZone, days + 1), date: isoDay(start, timeZone) };
}

/** The day a brief plans: tomorrow for a night brief, today for the rest. */
export const briefDay = (now: Date, timeZone: string, kind: string): DayWindow => dayWindow(now, timeZone, kind === 'night' ? 1 : 0);

/** How far back activity such as email, chat and edits is read. */
const ACTIVITY_MS = 86_400_000;

const summarizeTasks = (items: Dict[]) => {
  const dated = items.filter((t) => typeof t.due === 'string' && t.due).sort((a, b) => String(a.due).localeCompare(String(b.due)));
  const next = dated[0];
  return `${plural(items.length, 'open task')}, ${dated.length} with a due date.${next ? ` Next due: ${clip(next.task, 80)} on ${next.due}.` : ''}`;
};

const RECENT_DAYS = 1;
const daysAgo = (now: Date, days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();

/** A time as milliseconds: an ISO string, or Slack's seconds since 1970 as a string. NaN when it can't be read. */
const timeOf = (value: unknown): number => {
  if (typeof value === 'number') return value < 1e12 ? value * 1000 : value;
  if (typeof value !== 'string' || !value) return NaN;
  if (/^\d+(\.\d+)?$/.test(value)) return Number(value) * 1000;
  return Date.parse(value);
};

/** Activity from the last 24 hours, by the given field. An item whose time can't be read is kept, since it can't be judged. */
const keepRecent = (field: string) => (items: unknown[], now: Date) => {
  const since = now.getTime() - ACTIVITY_MS;
  return items.filter((item) => {
    const at = timeOf(asDict(item)[field]);
    return Number.isNaN(at) || at >= since;
  });
};

const keepLastEmails = (items: unknown[], now: Date) => {
  const time = (item: unknown) => timeOf(asDict(item).date) || 0;
  return [...keepRecent('date')(items, now)].sort((a, b) => time(b) - time(a)).slice(0, LAST_EMAILS);
};

const TASKS_KEPT = 30;

/** Tasks due on the brief's day, or overdue. Tasks with no due date wait for a day they're due. */
const keepDue = (items: unknown[], now: Date, timeZone: string, day = dayWindow(now, timeZone)) =>
  items
    .filter((item) => {
      const due = asDict(item).due;
      return typeof due === 'string' && due.slice(0, 10) <= day.date;
    })
    .sort((a, b) => String(asDict(a).due).localeCompare(String(asDict(b).due)))
    .slice(0, TASKS_KEPT);

const summarizeEmails = (items: Dict[]) => {
  const unread = items.filter((m) => m.unread).length;
  const latest = items[0]!;
  const sender = senderName(latest.from);
  return `${items.length === 1 ? 'Last email' : `Last ${items.length} emails`}, ${unread} unread. Latest: ${clip(latest.subject, 90)}${sender ? ` from ${sender}` : ''}.`;
};

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Events on the brief's day, including those already over, so the day plan keeps the whole day. */
const keepOnDay = (items: unknown[], now: Date, timeZone: string, day = dayWindow(now, timeZone)) =>
  items.filter((item) => {
    const { start, end } = asDict(item);
    // An all-day event has dates, and its end date is the day after it ends.
    if (typeof start === 'string' && DATE_ONLY.test(start)) {
      const last = typeof end === 'string' && DATE_ONLY.test(end) ? end : null;
      return start <= day.date && (last ? last > day.date : start === day.date);
    }
    const from = timeOf(start);
    if (Number.isNaN(from)) return true;
    // An event counts on the day it starts, and on any day it runs into.
    const to = timeOf(end);
    return from < day.end.getTime() && (from >= day.start.getTime() || (!Number.isNaN(to) && to > day.start.getTime()));
  });

/** Calendars are read from the start of today to the end of tomorrow, so a night brief's cached copy has tomorrow. */
const calendarRange = (now: Date, timeZone: string) => ({ from: startOfDay(now, timeZone), to: startOfDay(now, timeZone, 2) });

const summarizeMeetings = (items: Dict[], timeZone: string) => {
  const named = items.slice(0, MEETINGS_NAMED).map((e) => {
    const start = new Date(String(e.start));
    const day = Number.isNaN(start.getTime()) ? '' : ` (${new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short' }).format(start)})`;
    const people = Array.isArray(e.attendees) ? joinNames(e.attendees as string[]) : '';
    return `${clip(e.title, 60) || 'Untitled'}${day}${people ? ` with ${people}` : ''}`;
  });
  const more = items.length - named.length;
  return `${plural(items.length, 'meeting')}: ${named.join('; ')}${more > 0 ? `, and ${more} more` : ''}.`;
};

const summarizeIssues = (items: Dict[]) => {
  const states = new Map<string, number>();
  for (const i of items) states.set(String(i.state || 'No state'), (states.get(String(i.state || 'No state')) ?? 0) + 1);
  const top = [...states].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([state, n]) => `${n} ${state}`);
  return `${plural(items.length, 'issue')}: ${top.join(', ')}.`;
};

const summarizeCode = (review: string) => (items: Dict[]) => {
  const reviews = items.filter((i) => i.type === review.replaceAll(' ', '_')).length;
  const repos = distinct(items.map((i) => i.repo));
  return `${plural(reviews, review)} and ${plural(items.length - reviews, 'issue')} assigned to you, across ${joinNames(repos.slice(0, 3))}${repos.length > 3 ? ` and ${repos.length - 3} more` : ''}.`;
};

const summarizeEdits = (noun: string) => (items: Dict[]) => `${plural(items.length, noun)} changed in the last day. Latest: ${clip(items[0]!.title, 90) || 'Untitled'}.`;

const summarizeDeals = (items: Dict[]) => {
  const dated = items.filter((d) => d.closes).sort((a, b) => String(a.closes).localeCompare(String(b.closes)));
  const next = dated[0];
  return `${plural(items.length, 'open deal')}.${next ? ` Next to close: ${clip(next.deal, 80)} on ${next.closes}.` : ''}`;
};

/** Chat messages arrive as HTML; the brief only needs the words. */
const plainText = (html: unknown) => clip(typeof html === 'string' ? html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&') : '');

const AI_TERMS = /\b(ai|llm|gpt|claude|anthropic|openai|gemini|mistral|agents?|machine learning|inference|model)\b/i;

export const COMPOSIO_TOOLKITS: ComposioToolkit[] = [
  {
    slug: 'gmail',
    name: 'Gmail',
    category: 'Email',
    description: 'Commitments, requests and deadlines from up to 5 emails in the last 24 hours',
    async collect(gateway, account) {
      const data = await gateway.execute('GMAIL_FETCH_EMAILS', { max_results: LAST_EMAILS, query: 'newer_than:1d', user_id: 'me' }, account?.id);
      return asList(data.messages).map((raw) => {
        const m = asDict(raw);
        return {
          account: account?.label,
          from: clip(m.sender, 120),
          subject: clip(m.subject, 160),
          date: clip(m.messageTimestamp, 40),
          unread: asList(m.labelIds).includes('UNREAD'),
          snippet: clip(asDict(m.preview).body ?? m.messageText, 200),
        };
      });
    },
    keep: keepLastEmails,
    summarize: summarizeEmails,
  },
  {
    slug: 'googlecalendar',
    name: 'Google Calendar',
    category: 'Calendar',
    description: "The day's meetings and who attends",
    async collect(gateway, account, now, timeZone) {
      const { from, to } = calendarRange(now, timeZone);
      const data = asDict(await gateway.proxy({
        accountId: account!.id,
        endpoint: '/calendars/primary/events',
        method: 'GET',
        query: {
          timeMin: from.toISOString(),
          timeMax: to.toISOString(),
          singleEvents: 'true',
          orderBy: 'startTime',
          maxResults: 25,
        },
      }));
      return asList(data.items).map((raw) => {
        const e = asDict(raw);
        return {
          account: account?.label,
          title: clip(e.summary, 160),
          start: asDict(e.start).dateTime ?? asDict(e.start).date,
          end: asDict(e.end).dateTime ?? asDict(e.end).date,
          // Names only: other people's addresses aren't needed, and rooms and you aren't attendees.
          attendees: asList(e.attendees).map(asDict).filter((a) => !a.self && !a.resource)
            .map((a) => clip(a.displayName, 60) || clip(a.email, 120).split('@')[0]).filter(Boolean).slice(0, ATTENDEES_KEPT),
        };
      });
    },
    keep: keepOnDay,
    summarize: summarizeMeetings,
  },
  {
    slug: 'github',
    name: 'GitHub',
    category: 'Code',
    description: 'Issues and pull requests assigned to you, updated in the last 24 hours',
    async collect(gateway, account) {
      const data = await gateway.proxy({
        accountId: account!.id,
        endpoint: 'https://api.github.com/issues',
        method: 'GET',
        query: { filter: 'assigned', state: 'open', sort: 'updated', per_page: 20 },
      });
      return asList(data).map((raw) => {
        const i = asDict(raw);
        return {
          repo: clip(asDict(i.repository).full_name, 100),
          title: clip(i.title, 160),
          type: i.pull_request ? 'pull_request' : 'issue',
          updated: i.updated_at,
        };
      });
    },
    keep: keepRecent('updated'),
    summarize: summarizeCode('pull request'),
  },
  {
    slug: 'slack',
    name: 'Slack',
    category: 'Chat',
    description: 'Messages from the last 24 hours in channels you belong to',
    async collect(gateway, account) {
      const list = await gateway.execute('SLACK_LIST_CONVERSATIONS', { limit: 50, exclude_archived: true }, account?.id);
      // Slack can leave out is_member, so only skip channels it says you're not in.
      const channels = asList(list.channels).map(asDict).filter((c) => c.is_member !== false).slice(0, 5);
      const facts: unknown[] = [];
      let readable = 0;
      let lastError: unknown;
      for (const channel of channels) {
        try {
          const history = await gateway.execute('SLACK_FETCH_CONVERSATION_HISTORY', { channel: channel.id, limit: 10 }, account?.id);
          readable++;
          for (const raw of asList(history.messages)) {
            facts.push({ channel: clip(channel.name, 80), text: clip(asDict(raw).text), ts: asDict(raw).ts });
          }
        } catch (error) {
          // One private channel shouldn't lose the rest, but a rate limit must still stop this tool.
          if (error instanceof RateLimitError) throw error;
          lastError = error;
        }
      }
      if (channels.length && !readable) throw lastError;
      return facts;
    },
    keep: keepRecent('ts'),
    summarize(items) {
      return `${plural(items.length, 'recent message')} across ${joinNames(distinct(items.map((m) => m.channel)).map((c) => `#${c}`))}.`;
    },
  },
  {
    slug: 'todoist',
    name: 'Todoist',
    category: 'Tasks',
    description: 'Tasks due today or overdue, with priorities',
    async collect(gateway, account) {
      const data = asDict(await gateway.proxy({ accountId: account!.id, endpoint: '/api/v1/tasks', method: 'GET', query: { limit: 200 } }));
      return asList(data.results).map((raw) => {
        const t = asDict(raw);
        return { task: clip(t.content, 160), due: asDict(t.due).date ?? null, priority: t.priority };
      });
    },
    keep: keepDue,
    summarize: summarizeTasks,
  },
  {
    slug: 'googletasks',
    name: 'Google Tasks',
    category: 'Tasks',
    description: 'Tasks due today or overdue, across your task lists',
    async collect(gateway, account) {
      const base = 'https://tasks.googleapis.com/tasks/v1';
      const lists = asList(asDict(await gateway.proxy({ accountId: account!.id, endpoint: `${base}/users/@me/lists`, method: 'GET', query: { maxResults: 10 } })).items).map(asDict);
      const facts: unknown[] = [];
      for (const list of lists) {
        const data = asDict(await gateway.proxy({
          accountId: account!.id,
          endpoint: `${base}/lists/${encodeURIComponent(String(list.id))}/tasks`,
          method: 'GET',
          query: { showCompleted: 'false', showHidden: 'false', maxResults: 50 },
        }));
        for (const raw of asList(data.items)) {
          const t = asDict(raw);
          if (t.status === 'completed' || !clip(t.title)) continue;
          facts.push({ task: clip(t.title, 160), due: typeof t.due === 'string' ? t.due.slice(0, 10) : null, list: clip(list.title, 60), notes: clip(t.notes) });
        }
      }
      return facts;
    },
    keep: keepDue,
    summarize: summarizeTasks,
  },
  {
    slug: 'linear',
    name: 'Linear',
    category: 'Code',
    description: 'Issues updated in the last 24 hours, and their state',
    async collect(gateway, account) {
      const query = 'query { issues(first: 50) { nodes { identifier title priority updatedAt state { name type } team { name } } } }';
      const data = asDict(await gateway.proxy({ accountId: account!.id, endpoint: '/graphql', method: 'POST', body: { query } }));
      return asList(asDict(asDict(data.data).issues).nodes).map((raw) => {
        const i = asDict(raw);
        return {
          id: clip(i.identifier, 30),
          title: clip(i.title, 160),
          state: clip(asDict(i.state).name, 40),
          team: clip(asDict(i.team).name, 60),
          priority: i.priority,
          updated: i.updatedAt,
        };
      });
    },
    keep: keepRecent('updated'),
    summarize: summarizeIssues,
  },
  {
    slug: 'outlook',
    name: 'Outlook',
    category: 'Email',
    description: 'Commitments, requests and deadlines from up to 5 emails in the last 24 hours',
    async collect(gateway, account, now) {
      const data = asDict(await gateway.proxy({
        accountId: account!.id,
        endpoint: 'https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages',
        method: 'GET',
        query: { $top: LAST_EMAILS, $orderby: 'receivedDateTime desc', $filter: `receivedDateTime ge ${daysAgo(now, 1)}`, $select: 'subject,from,receivedDateTime,isRead,bodyPreview' },
      }));
      return asList(data.value).map((raw) => {
        const m = asDict(raw);
        const sender = asDict(asDict(m.from).emailAddress);
        return { account: account?.label, from: clip(sender.name || sender.address, 120), subject: clip(m.subject, 160), date: clip(m.receivedDateTime, 40), unread: m.isRead === false, snippet: clip(m.bodyPreview, 200) };
      });
    },
    keep: keepLastEmails,
    summarize: summarizeEmails,
  },
  {
    slug: 'calendly',
    name: 'Calendly',
    category: 'Calendar',
    description: "The day's booked calls, and who booked them",
    async collect(gateway, account, now, timeZone) {
      const { from, to } = calendarRange(now, timeZone);
      const get = async (endpoint: string, query?: Record<string, string | number>) =>
        asDict(await gateway.proxy({ accountId: account!.id, endpoint: `https://api.calendly.com${endpoint}`, method: 'GET', ...(query ? { query } : {}) }));
      const user = asDict((await get('/users/me')).resource).uri;
      const events = asList((await get('/scheduled_events', {
        user: String(user),
        status: 'active',
        min_start_time: from.toISOString(),
        max_start_time: to.toISOString(),
        sort: 'start_time:asc',
        count: 20,
      })).collection).map(asDict);
      return Promise.all(events.map(async (e) => {
        const id = String(e.uri).split('/').pop();
        const invitees = asList((await get(`/scheduled_events/${encodeURIComponent(String(id))}/invitees`, { count: ATTENDEES_KEPT })).collection).map(asDict);
        return { title: clip(e.name, 160), start: e.start_time, end: e.end_time, attendees: invitees.map((i) => clip(i.name, 60)).filter(Boolean) };
      }));
    },
    keep: keepOnDay,
    summarize: summarizeMeetings,
  },
  {
    slug: 'notion',
    name: 'Notion',
    category: 'Files and docs',
    description: 'Pages changed in the last 24 hours',
    async collect(gateway, account, now) {
      const data = asDict(await gateway.proxy({
        accountId: account!.id,
        endpoint: 'https://api.notion.com/v1/search',
        method: 'POST',
        headers: { 'Notion-Version': '2022-06-28' },
        body: { filter: { property: 'object', value: 'page' }, sort: { direction: 'descending', timestamp: 'last_edited_time' }, page_size: 20 },
      }));
      const since = Date.parse(daysAgo(now, RECENT_DAYS));
      return asList(data.results).map(asDict).filter((p) => Date.parse(String(p.last_edited_time)) >= since).map((p) => {
        const titled = Object.values(asDict(p.properties)).map(asDict).find((v) => v.type === 'title');
        return { title: clip(asList(titled?.title).map((t) => asDict(t).plain_text).join(''), 160), edited: p.last_edited_time };
      });
    },
    keep: keepRecent('edited'),
    summarize: summarizeEdits('page'),
  },
  {
    slug: 'googledrive',
    name: 'Google Drive',
    category: 'Files and docs',
    description: 'Files changed in the last 24 hours',
    async collect(gateway, account, now) {
      const data = asDict(await gateway.proxy({
        accountId: account!.id,
        endpoint: 'https://www.googleapis.com/drive/v3/files',
        method: 'GET',
        query: { q: `trashed = false and modifiedTime > '${daysAgo(now, RECENT_DAYS)}'`, orderBy: 'modifiedTime desc', pageSize: 20, fields: 'files(name,modifiedTime,owners(displayName))' },
      }));
      return asList(data.files).map(asDict).map((f) => ({ title: clip(f.name, 160), edited: f.modifiedTime, owner: clip(asDict(asList(f.owners)[0]).displayName, 60) }));
    },
    keep: keepRecent('edited'),
    summarize: summarizeEdits('file'),
  },
  {
    slug: 'asana',
    name: 'Asana',
    category: 'Tasks',
    description: 'Your tasks due today or overdue',
    async collect(gateway, account) {
      const base = 'https://app.asana.com/api/1.0';
      const workspaces = asList(asDict(await gateway.proxy({ accountId: account!.id, endpoint: `${base}/workspaces`, method: 'GET', query: { limit: 10 } })).data).map(asDict);
      const facts: unknown[] = [];
      for (const workspace of workspaces) {
        const data = asDict(await gateway.proxy({
          accountId: account!.id,
          endpoint: `${base}/tasks`,
          method: 'GET',
          query: { assignee: 'me', workspace: String(workspace.gid), completed_since: 'now', opt_fields: 'name,due_on', limit: 50 },
        }));
        for (const raw of asList(data.data)) {
          const t = asDict(raw);
          if (clip(t.name)) facts.push({ task: clip(t.name, 160), due: t.due_on ?? null, list: clip(workspace.name, 60) });
        }
      }
      return facts;
    },
    keep: keepDue,
    summarize: summarizeTasks,
  },
  {
    slug: 'trello',
    name: 'Trello',
    category: 'Tasks',
    description: 'Your cards due today or overdue',
    async collect(gateway, account) {
      const data = await gateway.proxy({ accountId: account!.id, endpoint: 'https://api.trello.com/1/members/me/cards', method: 'GET', query: { filter: 'open', fields: 'name,due,dueComplete' } });
      return asList(data).map(asDict).filter((c) => !c.dueComplete && clip(c.name)).map((c) => ({ task: clip(c.name, 160), due: typeof c.due === 'string' ? c.due.slice(0, 10) : null }));
    },
    keep: keepDue,
    summarize: summarizeTasks,
  },
  {
    slug: 'jira',
    name: 'Jira',
    category: 'Code',
    description: 'Your unresolved issues updated in the last 24 hours',
    async collect(gateway, account) {
      const data = asDict(await gateway.proxy({
        accountId: account!.id,
        // Relative, because each Jira site has its own address, which Composio fills in.
        endpoint: '/rest/api/3/search/jql',
        method: 'GET',
        query: { jql: 'assignee = currentUser() AND resolution = Unresolved ORDER BY updated DESC', maxResults: 30, fields: 'summary,status,priority,duedate,updated' },
      }));
      return asList(data.issues).map(asDict).map((i) => {
        const f = asDict(i.fields);
        return { id: clip(i.key, 30), title: clip(f.summary, 160), state: clip(asDict(f.status).name, 40), priority: clip(asDict(f.priority).name, 30), due: f.duedate ?? null, updated: f.updated };
      });
    },
    keep: keepRecent('updated'),
    summarize: summarizeIssues,
  },
  {
    slug: 'gitlab',
    name: 'GitLab',
    category: 'Code',
    description: 'Issues and merge requests assigned to you, updated in the last 24 hours',
    async collect(gateway, account) {
      const read = async (path: string, type: string) => {
        const data = await gateway.proxy({ accountId: account!.id, endpoint: `https://gitlab.com/api/v4/${path}`, method: 'GET', query: { scope: 'assigned_to_me', state: 'opened', order_by: 'updated_at', per_page: 20 } });
        return asList(data).map(asDict).map((i) => ({ repo: clip(asDict(i.references).full, 100).replace(/[#!]\d+$/, ''), title: clip(i.title, 160), type, updated: i.updated_at }));
      };
      return [...await read('issues', 'issue'), ...await read('merge_requests', 'merge_request')];
    },
    keep: keepRecent('updated'),
    summarize: summarizeCode('merge request'),
  },
  {
    slug: 'hubspot',
    name: 'HubSpot',
    category: 'CRM',
    description: 'Open deals and when they should close',
    async collect(gateway, account) {
      const data = asDict(await gateway.proxy({ accountId: account!.id, endpoint: 'https://api.hubapi.com/crm/v3/objects/deals', method: 'GET', query: { limit: 50, properties: 'dealname,dealstage,closedate,amount' } }));
      return asList(data.results).map((raw) => asDict(asDict(raw).properties))
        .filter((d) => !/^closed/i.test(String(d.dealstage)))
        .map((d) => ({ deal: clip(d.dealname, 160), stage: clip(d.dealstage, 60), closes: typeof d.closedate === 'string' ? d.closedate.slice(0, 10) : null, amount: d.amount ?? null }));
    },
    summarize: summarizeDeals,
  },
  {
    slug: 'salesforce',
    name: 'Salesforce',
    category: 'CRM',
    description: 'Open opportunities you own, and when they should close',
    async collect(gateway, account) {
      // Relative, because each Salesforce org has its own address, which Composio fills in.
      const me = asDict(await gateway.proxy({ accountId: account!.id, endpoint: '/services/oauth2/userinfo', method: 'GET' }));
      const owner = String(me.user_id ?? '').replace(/[^A-Za-z0-9]/g, '');
      if (!owner) return [];
      const data = asDict(await gateway.proxy({
        accountId: account!.id,
        endpoint: '/services/data/v60.0/query',
        method: 'GET',
        query: { q: `SELECT Name, StageName, CloseDate, Amount FROM Opportunity WHERE IsClosed = false AND OwnerId = '${owner}' ORDER BY CloseDate ASC LIMIT 50` },
      }));
      return asList(data.records).map(asDict).map((o) => ({ deal: clip(o.Name, 160), stage: clip(o.StageName, 60), closes: typeof o.CloseDate === 'string' ? o.CloseDate.slice(0, 10) : null, amount: o.Amount ?? null }));
    },
    summarize: summarizeDeals,
  },
  {
    slug: 'clickup',
    name: 'ClickUp',
    category: 'Tasks',
    description: 'Your tasks due today or overdue',
    async collect(gateway, account) {
      const base = 'https://api.clickup.com/api/v2';
      const get = async (endpoint: string, query?: Record<string, string | number>) =>
        asDict(await gateway.proxy({ accountId: account!.id, endpoint: `${base}${endpoint}`, method: 'GET', ...(query ? { query } : {}) }));
      const me = asDict((await get('/user')).user).id;
      const teams = asList((await get('/team')).teams).map(asDict).slice(0, 5);
      const facts: unknown[] = [];
      for (const team of teams) {
        const data = await get(`/team/${encodeURIComponent(String(team.id))}/task`, { 'assignees[]': String(me), include_closed: 'false', subtasks: 'true', order_by: 'due_date' });
        for (const raw of asList(data.tasks)) {
          const t = asDict(raw);
          if (!clip(t.name)) continue;
          const due = Number(t.due_date);
          facts.push({ task: clip(t.name, 160), due: due ? new Date(due).toISOString().slice(0, 10) : null, list: clip(asDict(t.list).name, 60), status: clip(asDict(t.status).status, 40) });
        }
      }
      return facts;
    },
    keep: keepDue,
    summarize: summarizeTasks,
  },
  {
    slug: 'microsoft_todo',
    name: 'Microsoft To Do',
    category: 'Tasks',
    description: 'Tasks due today or overdue, across your lists',
    async collect(gateway, account) {
      const base = 'https://graph.microsoft.com/v1.0/me/todo/lists';
      const lists = asList(asDict(await gateway.proxy({ accountId: account!.id, endpoint: base, method: 'GET', query: { $top: 10 } })).value).map(asDict);
      const facts: unknown[] = [];
      for (const list of lists) {
        const data = asDict(await gateway.proxy({
          accountId: account!.id,
          endpoint: `${base}/${encodeURIComponent(String(list.id))}/tasks`,
          method: 'GET',
          query: { $filter: "status ne 'completed'", $top: 50 },
        }));
        for (const raw of asList(data.value)) {
          const t = asDict(raw);
          if (t.status === 'completed' || !clip(t.title)) continue;
          const due = asDict(t.dueDateTime).dateTime;
          facts.push({ task: clip(t.title, 160), due: typeof due === 'string' ? due.slice(0, 10) : null, list: clip(list.displayName, 60), important: t.importance === 'high' });
        }
      }
      return facts;
    },
    keep: keepDue,
    summarize: summarizeTasks,
  },
  {
    slug: 'microsoft_teams',
    name: 'Microsoft Teams',
    category: 'Chat',
    description: 'The latest message in chats active in the last 24 hours',
    async collect(gateway, account, now) {
      const data = asDict(await gateway.proxy({
        accountId: account!.id,
        endpoint: 'https://graph.microsoft.com/v1.0/me/chats',
        method: 'GET',
        query: { $expand: 'lastMessagePreview', $orderby: 'lastMessagePreview/createdDateTime desc', $top: 20 },
      }));
      const since = Date.parse(daysAgo(now, RECENT_DAYS));
      return asList(data.value).map(asDict).flatMap((chat) => {
        const last = asDict(chat.lastMessagePreview);
        const text = plainText(asDict(last.body).content);
        if (!text || !(Date.parse(String(last.createdDateTime)) >= since)) return [];
        return [{ chat: clip(chat.topic, 80) || (chat.chatType === 'oneOnOne' ? 'Direct message' : 'Group chat'), from: clip(asDict(asDict(last.from).user).displayName, 60), text, ts: last.createdDateTime }];
      });
    },
    summarize(items) {
      const latest = items[0]!;
      return `${plural(items.length, 'chat')} active in the last day. Latest: ${latest.from ? `${clip(latest.from, 40)} in ` : ''}${clip(latest.chat, 60)}.`;
    },
  },
  {
    slug: 'zoom',
    name: 'Zoom',
    category: 'Calendar',
    description: "The day's scheduled meetings",
    async collect(gateway, account, now, timeZone) {
      const data = asDict(await gateway.proxy({ accountId: account!.id, endpoint: 'https://api.zoom.us/v2/users/me/meetings', method: 'GET', query: { type: 'upcoming', page_size: 30 } }));
      const end = calendarRange(now, timeZone).to.getTime();
      return asList(data.meetings).map(asDict)
        .filter((m) => Date.parse(String(m.start_time)) < end)
        .sort((a, b) => String(a.start_time).localeCompare(String(b.start_time)))
        .map((m) => ({ title: clip(m.topic, 160), start: m.start_time, minutes: m.duration ?? null }));
    },
    keep: keepOnDay,
    summarize: summarizeMeetings,
  },
  {
    slug: 'sentry',
    name: 'Sentry',
    category: 'Code',
    description: 'Unresolved errors assigned to you, seen in the last 24 hours',
    async collect(gateway, account) {
      const base = 'https://sentry.io/api/0/organizations';
      const orgs = asList(await gateway.proxy({ accountId: account!.id, endpoint: `${base}/`, method: 'GET' })).map(asDict).slice(0, 3);
      const facts: unknown[] = [];
      for (const org of orgs) {
        const issues = await gateway.proxy({
          accountId: account!.id,
          endpoint: `${base}/${encodeURIComponent(String(org.slug))}/issues/`,
          method: 'GET',
          query: { query: 'is:unresolved assigned:me', statsPeriod: '14d', limit: 25 },
        });
        for (const raw of asList(issues)) {
          const i = asDict(raw);
          facts.push({ id: clip(i.shortId, 40), title: clip(i.title, 160), state: clip(i.level, 20), team: clip(asDict(i.project).slug, 60), events: i.count ?? null, updated: i.lastSeen });
        }
      }
      return facts;
    },
    keep: keepRecent('updated'),
    summarize: summarizeIssues,
  },
  {
    slug: 'hackernews',
    name: 'Hacker News',
    category: 'News',
    description: 'AI stories from the front page. No account needed',
    noAuth: true,
    async collect(gateway) {
      const top = await gateway.execute('HACKERNEWS_GET_TOP_STORIES', {});
      // The response wraps the id list under a key that isn't documented, so take the first list found.
      const ids = Object.values(top).map(asList).find((list) => list.length)?.slice(0, 60) ?? [];
      const stories = await Promise.all(ids.map(async (id) => {
        const data = asDict(await gateway.execute('HACKERNEWS_GET_ITEM', { id }));
        return asDict(data.item ?? data.response_data ?? data);
      }));
      return stories
        .filter((s) => typeof s.title === 'string' && AI_TERMS.test(s.title))
        .slice(0, 10)
        .map((s) => ({ title: clip(s.title), score: s.score, url: s.url }));
    },
    summarize(items) {
      const top = [...items].sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0))[0]!;
      return `${plural(items.length, 'AI story', 'AI stories')} on the front page. Top story: ${clip(top.title, 100)}.`;
    },
  },
];

const PHONE_EVENTS_KEPT = 25;
const PHONE_REMINDERS_KEPT = 30;

/** "2026-11-07", or "2026-11-07 09:30" when it has a time, in the user's timezone. */
function localDue(iso: string, allDay: boolean, timeZone: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(at).map((p) => [p.type, p.value]));
  const day = `${parts.year}-${parts.month}-${parts.day}`;
  return allDay ? day : `${day} ${parts.hour}:${parts.minute}`;
}

export const PHONE_TOOLKITS: PhoneToolkit[] = [
  {
    slug: 'apple_calendar',
    name: 'Apple Calendar',
    category: 'Apple',
    description: "The day's events from every calendar on this iPhone. Read on the phone, no account needed",
    phone: 'calendar',
    async collect(phone, now, timeZone) {
      const { from, to } = calendarRange(now, timeZone);
      // What OS added itself reaches the brief as goals, not as something from your calendar.
      const events = (await phone.events(from, to)).filter((e) => !addedByOs(e));
      return [...events]
        .sort((a, b) => (Date.parse(a.start) || 0) - (Date.parse(b.start) || 0))
        .slice(0, PHONE_EVENTS_KEPT)
        .map((e) => ({
          calendar: clip(e.calendar, 60),
          title: clip(e.title, 160),
          start: e.start,
          end: e.end,
          ...(e.allDay ? { allDay: true } : {}),
          ...(clip(e.location) ? { location: clip(e.location, 120) } : {}),
          attendees: e.attendees.map((name) => clip(name, 60)).filter(Boolean).slice(0, ATTENDEES_KEPT),
        }));
    },
    keep: keepOnDay,
    summarize: summarizeMeetings,
  },
  {
    slug: 'apple_reminders',
    name: 'Apple Reminders',
    category: 'Apple',
    description: 'Reminders due today or overdue, across your lists. Read on the phone, no account needed',
    phone: 'reminders',
    async collect(phone, now, timeZone) {
      const reminders = await phone.reminders();
      const time = (due: string | null) => (due ? Date.parse(due) || Infinity : Infinity);
      // Only reminders due by the end of tomorrow can be due on a brief's day.
      const last = startOfDay(now, timeZone, 2).getTime();
      return reminders
        .filter((r) => !addedByOs(r) && clip(r.title) && time(r.due) < last)
        .sort((a, b) => time(a.due) - time(b.due))
        .slice(0, PHONE_REMINDERS_KEPT)
        .map((r) => {
          const due = r.due ? localDue(r.due, r.allDay, timeZone) : '';
          const overdue = Boolean(r.due) && (r.allDay ? due < localDue(now.toISOString(), true, timeZone) : time(r.due) < now.getTime());
          return {
            task: clip(r.title, 160),
            due: due || null,
            list: clip(r.list, 60),
            ...(overdue ? { overdue: true } : {}),
            ...(clip(r.notes) ? { notes: clip(r.notes) } : {}),
          };
        });
    },
    keep: keepDue,
    summarize: summarizeTasks,
  },
];

export const TOOLKITS: Toolkit[] = [...COMPOSIO_TOOLKITS, ...PHONE_TOOLKITS];

export const toolkitBySlug = (slug: string): Toolkit | undefined => TOOLKITS.find((t) => t.slug === slug);
/** A Composio tool by slug, for code that calls it through a gateway. */
export const composioToolkit = (slug: string): ComposioToolkit | undefined => COMPOSIO_TOOLKITS.find((t) => t.slug === slug);
