import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Pressable, Text, useWindowDimensions, View, type TextStyle } from 'react-native';
import type { Brief, Kind } from '../api';
import { BriefProgress, useBriefProgress } from '../BriefProgress';
import { Markdown } from '../Markdown';
import { ListenButton } from '../VoiceControls';
import { SwipeRow } from '../SwipeRow';
import type { Api } from '../api';
import { useRefresh } from '../refresh';
import { autoBriefFor, freshness } from '../staleBrief';
import { shortDay } from '../core/commit';
import { planItem, PLANNED } from '../core/plan';
import { parseBrief, type NoiseItem, type Priority } from '../parseBrief';
import { onScreen, signalNoise, type SignalNoise } from '../todayLayout';
import { Button, display, ErrorNote, F, Loading, message, R, Screen, useColors } from '../ui';

const WIDE_AT = 860;
/** One readable column; the page doesn't spread out on a tablet. */
const PAGE_WIDTH = 720;
const KINDS: Kind[] = ['morning', 'afternoon', 'evening', 'night'];
const KIND_LABEL: Record<Kind, string> = { morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening', night: 'Night' };
const GREETING: Record<Kind, string> = { morning: 'Good morning', afternoon: 'Good afternoon', evening: 'Good evening', night: 'Good night' };
const edition = (kind: Kind) => `${KIND_LABEL[kind] ?? kind} brief`;
/** The brief that fits the time of day: morning until noon, afternoon until five, evening until nine, then night. */
export const kindForHour = (hour: number): Kind => (hour < 5 ? 'night' : hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : hour < 21 ? 'evening' : 'night');
// Built from parts, because iOS orders a combined weekday and date oddly ("6 November 2026 Friday").
const part = (iso: string, options: Intl.DateTimeFormatOptions) => new Date(iso).toLocaleDateString(undefined, options);
const longDate = (iso: string) => `${part(iso, { weekday: 'long' })}, ${part(iso, { day: 'numeric', month: 'long', year: 'numeric' })}`;
const shortDate = (iso: string) => `${part(iso, { weekday: 'short' })}, ${part(iso, { day: 'numeric', month: 'short' })}`;
const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const pad = (n: number) => String(n).padStart(2, '0');

// ——— Building blocks ———————————————————————————————————————————————

function Rule({ strong }: { strong?: boolean }) {
  const c = useColors();
  return <View style={{ height: 1, backgroundColor: strong ? c.line2 : c.line }} />;
}

/** A section's head: its name, and a measured aside such as "3 of 11 kept". */
function Head({ children, aside, tone }: { children: string; aside?: string | null; tone?: string }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
      <Text accessibilityRole="header" style={{ color: tone ?? c.text, ...display, fontSize: 30, lineHeight: 32 }}>{children}</Text>
      {aside ? <Text style={{ color: c.muted, fontFamily: F.mono, fontSize: 13, lineHeight: 18 }}>{aside}</Text> : null}
    </View>
  );
}

/** Hairline panel: one surface, rows divided by 1px seams. */
function Panel({ children, tone }: { children: ReactNode; tone?: 'deep' }) {
  const c = useColors();
  return (
    <View style={{ borderWidth: 1, borderColor: c.line, borderRadius: R.card, backgroundColor: tone === 'deep' ? c.deep : c.card, overflow: 'hidden' }}>
      {children}
    </View>
  );
}

function Row({ children, first }: { children: ReactNode; first?: boolean }) {
  const c = useColors();
  return <View style={{ paddingHorizontal: 16, paddingVertical: 14, gap: 6, borderTopWidth: first ? 0 : 1, borderColor: c.line }}>{children}</View>;
}

/** A chip carries state only. */
function Tag({ label, fg, bg, mono }: { label: string; fg: string; bg: string; mono?: boolean }) {
  const c = useColors();
  return (
    <View style={{ borderWidth: 1, borderColor: bg === 'transparent' ? c.line : bg, backgroundColor: bg, borderRadius: R.chip, paddingHorizontal: 8, paddingVertical: 1 }}>
      <Text style={{ color: fg, fontFamily: mono ? F.mono : F.sansMedium, fontSize: 12, lineHeight: 17, textTransform: 'lowercase' }}>{label}</Text>
    </View>
  );
}

function Collapsible({ title, aside, defaultOpen, children }: { title: string; aside?: string | null; defaultOpen: boolean; children: ReactNode }) {
  const c = useColors();
  const [open, setOpen] = useState(defaultOpen);
  return (
    <View style={{ gap: 12 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}${aside ? `, ${aside}` : ''}`}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((o) => !o)}
        style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}
      >
        <Text accessibilityRole="header" style={{ color: c.text, ...display, fontSize: 30, lineHeight: 32 }}>{title}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          {aside ? <Text style={{ color: c.muted, fontFamily: F.mono, fontSize: 13 }}>{aside}</Text> : null}
          <Text style={{ color: c.text, fontFamily: F.sansMedium, fontSize: 14 }}>{open ? 'hide' : 'show'}</Text>
        </View>
      </Pressable>
      {open ? children : null}
    </View>
  );
}

// ——— Masthead and summary ————————————————————————————————————————————

function Masthead({ brief, greeting, wide }: { brief: Brief; greeting: string; wide: boolean }) {
  const c = useColors();
  const meta: TextStyle = { color: c.muted, fontFamily: F.sans, fontSize: 13, lineHeight: 18 };
  const how = brief.trigger === 'offline'
    ? 'offline draft'
    : brief.trigger === 'schedule' ? 'on schedule' : 'on request';
  return (
    <View style={{ gap: 8 }}>
      <Text accessibilityRole="header" style={{ color: c.text, ...display, fontSize: wide ? 64 : 52, lineHeight: wide ? 62 : 50 }}>{greeting}</Text>
      <Text style={{ ...meta, color: c.ink2, fontFamily: F.sansMedium }}>{`${edition(brief.kind)}, ${longDate(brief.createdAt)}`}</Text>
      <Text style={meta}>
        <Text style={{ color: c.cool, fontFamily: F.mono }}>{clock(brief.createdAt)}</Text>
        {`  Written ${how}. ${brief.generator === 'ai' ? 'Ranked on this phone against your goals.' : 'Unranked digest.'}`}
      </Text>
    </View>
  );
}

// ——— Signals —————————————————————————————————————————————————————————

function PriorityRow({ priority, rank, lead, wide }: { priority: Priority; rank: number; lead: boolean; wide: boolean }) {
  const c = useColors();
  const size = lead ? (wide ? 20 : 18) : 16;
  return (
    <Row first={rank === 1}>
      <View style={{ flexDirection: 'row', gap: 14 }}>
        <Text style={{ color: c.muted, fontFamily: F.monoMedium, fontSize: 14, lineHeight: 22, width: 22 }}>{pad(rank)}</Text>
        <View style={{ flex: 1, gap: 8 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
            {priority.source ? <Tag label={priority.source} fg={c.ink2} bg="transparent" /> : null}
            {priority.level === 'critical' ? <Tag label="Critical" fg={c.danger} bg={c.dangerSoft} /> : priority.level === 'supporting' ? <Tag label="Supporting" fg={c.muted} bg="transparent" /> : null}
            {priority.score !== null ? <Text style={{ color: c.cool, fontFamily: F.mono, fontSize: 13, lineHeight: 18, marginLeft: 'auto' }}>{priority.score}<Text style={{ color: c.muted }}>/100</Text></Text> : null}
          </View>
          <Text style={{ color: c.text, fontFamily: F.sansMedium, fontSize: size, lineHeight: size * 1.35 }}>{priority.headline}</Text>
          {priority.action ? (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Text style={{ color: c.accent, fontFamily: F.sansBold, fontSize: lead ? 17 : 15, lineHeight: lead ? 25 : 22 }}>→</Text>
              <Text style={{ flex: 1, color: c.ink2, fontFamily: F.text, fontSize: lead ? 17 : 15, lineHeight: lead ? 25 : 22 }}>{priority.action}</Text>
            </View>
          ) : null}
          {priority.goal || priority.unaligned ? (
            <Text style={{ color: priority.goal ? c.ink2 : c.muted, fontFamily: F.sans, fontSize: 13, lineHeight: 18 }}>
              {priority.goal ? `against ${priority.goal}` : 'not tied to a goal'}
            </Text>
          ) : null}
        </View>
      </View>
    </Row>
  );
}

// ——— Signal vs noise ———————————————————————————————————————————————

/** Noise, struck through as an editor would cut it, with the score that cut it. */
function LeftOut({ items }: { items: NoiseItem[] }) {
  const c = useColors();
  return (
    <Panel tone="deep">
      {items.map((n, i) => (
        <Row key={i} first={i === 0}>
          <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
            {n.source ? <Tag label={n.source} fg={c.muted} bg="transparent" /> : null}
            <Text style={{ flex: 1, color: c.muted, fontFamily: F.text, fontSize: 15, lineHeight: 22, textDecorationLine: 'line-through' }}>{n.item}</Text>
            {n.score !== null ? <Text style={{ color: c.muted, fontFamily: F.mono, fontSize: 13 }}>{n.score}</Text> : null}
          </View>
          {n.reason ? <Text style={{ color: c.muted, fontFamily: F.sans, fontSize: 13, lineHeight: 18 }}>{n.reason}</Text> : null}
        </Row>
      ))}
    </Panel>
  );
}

/** One line of the filter: a tool, or all of them, with its counts and a bar. */
function ToolRow({ name, signals, noise, most, problem, selected, first, onPress }: { name: string; signals: number; noise: number; most: number; problem: string | null; selected: boolean; first: boolean; onPress(): void }) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={`${name}, ${problem ?? `${count(signals, 'signal')}, ${noise} noise`}`}
      onPress={onPress}
      style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10, borderTopWidth: first ? 0 : 1, borderColor: c.line, backgroundColor: selected ? c.accentSoft : 'transparent' }}
    >
      <Text numberOfLines={1} style={{ width: 120, color: selected ? c.accent : c.text, fontFamily: selected ? F.sansMedium : F.sans, fontSize: 14 }}>{name}</Text>
      {problem ? <Text numberOfLines={1} style={{ flex: 1, textAlign: 'right', color: c.muted, fontFamily: F.sans, fontSize: 13 }}>{problem}</Text> : (
        <>
          <View style={{ flex: 1, flexDirection: 'row', height: 8, borderRadius: 4, overflow: 'hidden', backgroundColor: c.bg }}>
            <View style={{ width: `${(signals / most) * 100}%`, backgroundColor: c.accent }} />
            <View style={{ width: `${(noise / most) * 100}%`, backgroundColor: c.line2 }} />
          </View>
          <Text style={{ width: 52, textAlign: 'right', color: c.muted, fontFamily: F.mono, fontSize: 13 }}>{`${signals} / ${noise}`}</Text>
        </>
      )}
    </Pressable>
  );
}

/** Every selected tool as a filter. Tapping the one shown goes back to all of them. */
function ToolFilter({ split, only, onOnly }: { split: SignalNoise; only: string | null; onOnly(slug: string | null): void }) {
  const c = useColors();
  const { total } = split;
  const most = Math.max(1, ...split.tools.map((t) => t.signals + t.noise));
  const chosen = split.tools.find((t) => t.slug === only);
  return (
    <View style={{ gap: 10 }}>
      <View accessibilityRole="radiogroup">
        <Panel>
          <ToolRow name="All tools" signals={total.signals} noise={total.noise} most={Math.max(1, total.signals + total.noise)} problem={null} selected={!chosen} first onPress={() => onOnly(null)} />
          {split.tools.map((t) => <ToolRow key={t.slug} name={t.name} signals={t.signals} noise={t.noise} most={most} problem={t.problem} selected={t.slug === only} first={false} onPress={() => onOnly(t.slug === only ? null : t.slug)} />)}
        </Panel>
      </View>
      {chosen?.problem ? <Text style={{ color: c.danger, fontFamily: F.sans, fontSize: 14, lineHeight: 20 }}>{`${chosen.name}: ${chosen.problem}`}</Text> : null}
      {chosen?.summary ? <Text style={{ color: c.ink2, fontFamily: F.text, fontSize: 15, lineHeight: 22 }}>{chosen.summary}</Text> : null}
    </View>
  );
}

// ——— The page ——————————————————————————————————————————————————————

const hm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Puts the first signals in free time in Apple Calendar, and says where they went. */
function PlanButton({ api, kind, signals }: { api: Api; kind: Kind; signals: Priority[] }) {
  const c = useColors();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<Awaited<ReturnType<Api['planDay']>> | null>(null);
  const first = Math.min(PLANNED, signals.length);
  const add = async () => {
    setBusy(true);
    try {
      setPlan(await api.planDay(kind, signals.map(planItem)));
      setError(null);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={{ gap: 10 }}>
      {plan ? (
        <View accessibilityLiveRegion="polite" style={{ gap: 4 }}>
          <Text style={{ color: c.text, fontFamily: F.sansMedium, fontSize: 15, lineHeight: 21 }}>{`In Apple Calendar for ${shortDay(plan.day)}`}</Text>
          {plan.blocks.map((b) => (
            <Text key={b.start.getTime()} style={{ color: c.ink2, fontFamily: F.text, fontSize: 15, lineHeight: 22 }}>
              <Text style={{ color: c.cool, fontFamily: F.mono, fontSize: 13 }}>{`${hm(b.start)}–${hm(b.end)}  `}</Text>{b.title}
            </Text>
          ))}
          {plan.left ? <Text style={{ color: c.muted, fontFamily: F.sans, fontSize: 13, lineHeight: 18 }}>{`No room for ${plan.left} more.`}</Text> : null}
        </View>
      ) : null}
      <ErrorNote message={error} />
      <Button label={plan ? 'Plan again' : first === 1 ? 'Plan this signal' : `Plan the top ${first} signals`} variant="secondary" busy={busy} onPress={() => void add()} />
      <Text style={{ color: c.muted, fontFamily: F.sans, fontSize: 13, lineHeight: 19 }}>
        Adds them to the OS calendar in Apple Calendar, in time that's free there between 9:00 and 21:00. Planning again replaces blocks that haven't started. With iCloud on, they go to your iCloud.
      </Text>
    </View>
  );
}

function FrontPage({ api, brief, wide, selected, plannable }: { api: Api; brief: Brief; wide: boolean; selected: string[]; plannable: boolean }) {
  const c = useColors();
  const [only, setOnly] = useState<string | null>(null);
  const parsed = useMemo(() => parseBrief(brief.markdown, brief.sources.map((s) => s.name)), [brief]);
  const greeting = parsed.greeting ?? GREETING[brief.kind] ?? edition(brief.kind);

  if (!parsed.structured) {
    return (
      <View style={{ gap: 20 }}>
        <Masthead brief={brief} greeting={greeting} wide={wide} />
        <ListenButton markdown={brief.markdown} />
        <Markdown source={brief.markdown} />
      </View>
    );
  }

  // A tool deselected in Settings while it was the filter falls back to all of them.
  const filter = only && selected.includes(only) ? only : null;
  const split = signalNoise(parsed, brief.sources, selected, filter);
  const planned = filter ? signalNoise(parsed, brief.sources, selected, null).signals : split.signals;
  return (
    <View style={{ gap: 32 }}>
      <Masthead brief={brief} greeting={greeting} wide={wide} />
      <ListenButton markdown={onScreen(brief.markdown)} />
      {parsed.notice ? <Text style={{ color: c.muted, fontFamily: F.text, fontSize: 15, lineHeight: 22 }}>{parsed.notice}</Text> : null}
      <View style={{ gap: 16 }}>
        <Head aside={`${count(split.signals.length, 'signal')} · ${split.noise.length} noise`}>signal vs noise</Head>
        {split.tools.length ? <ToolFilter split={split} only={filter} onOnly={setOnly} /> : null}
        {split.signals.length ? (
          <Panel>{split.signals.map((p, i) => <PriorityRow key={i} priority={p} rank={i + 1} lead={i === 0} wide={wide} />)}</Panel>
        ) : parsed.prioritiesText && !parsed.priorities.length && !filter ? <Markdown source={parsed.prioritiesText} /> : (
          <Text style={{ color: c.muted, fontFamily: F.text, fontSize: 15 }}>No signals today.</Text>
        )}
        {plannable && planned.length ? <PlanButton api={api} kind={brief.kind} signals={planned} /> : null}
        {split.noise.length ? (
          <Collapsible title="noise" aside={`${count(split.noise.length, 'item')} left out`} defaultOpen={false}>
            <LeftOut items={split.noise} />
          </Collapsible>
        ) : null}
      </View>
    </View>
  );
}

/** Shown above a brief from an earlier day: either today's is being written, or it can't be yet. */
function StaleNote({ brief, generating }: { brief: Brief; generating: boolean }) {
  const c = useColors();
  const showing = shortDate(brief.createdAt);
  const text = generating
    ? `Writing today's brief with fresh tool data… Showing ${showing} until it's ready.`
    : `Outdated: this brief is from ${shortDate(brief.createdAt)}. Write a new one below.`;
  return (
    <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderLeftWidth: 3, borderColor: c.line, borderLeftColor: generating ? c.cool : c.danger, borderRadius: R.control, backgroundColor: c.card, paddingHorizontal: 12, paddingVertical: 10 }}>
      <Text style={{ flex: 1, color: c.text, fontFamily: F.sansMedium, fontSize: 14, lineHeight: 20 }}>{text}</Text>
    </View>
  );
}

export function TodayScreen({ api, selected, hasSchedules, onSchedule }: { api: Api; selected: string[]; hasSchedules: boolean; onSchedule(): void }) {
  const c = useColors();
  const { width } = useWindowDimensions();
  const wide = width >= WIDE_AT;
  const [briefs, setBriefs] = useState<Brief[] | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [busy, setBusy] = useState<Kind | 'refresh' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { refreshKey } = useRefresh();
  const auto = useMemo(() => autoBriefFor(api), [api]);
  const [generating, setGenerating] = useState(() => auto.pending() !== null);
  const progress = useBriefProgress();
  const [watching, setWatching] = useState<{ kind: Kind; error: string | null } | null>(null);

  const load = useCallback(async () => {
    try {
      setBriefs((await api.briefs()).briefs);
      setError(null);
    } catch (e) {
      setError(message(e));
    }
  }, [api]);

  /** Reloads the list after a failure, keeping the error shown. */
  const reloadQuietly = useCallback(() => {
    api.briefs().then(({ briefs: list }) => setBriefs(list), () => undefined);
  }, [api]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  // The newest brief is from an earlier day: ask for today's, once. The guard lives outside this
  // screen, so re-renders, tab switches and reopening the app join the same request.
  useEffect(() => {
    if (!briefs) return;
    const request = auto.maybeGenerate(briefs);
    if (!request) {
      setGenerating(false);
      return;
    }
    let live = true;
    setGenerating(true);
    request
      .then((brief) => {
        if (!live) return;
        setBriefs((list) => [brief, ...(list ?? []).filter((b) => b.id !== brief.id)]);
        setOpenId(null);
      })
      .catch((e) => {
        if (!live) return;
        setError(message(e));
        reloadQuietly();
      })
      .finally(() => live && setGenerating(false));
    return () => {
      live = false;
    };
  }, [auto, briefs, reloadQuietly]);

  const [confirmAll, setConfirmAll] = useState(false);
  /** Hidden at once, then archived in the phone's store. */
  const archive = async (ids: number[]) => {
    setConfirmAll(false);
    setBriefs((list) => (list ?? []).filter((b) => !ids.includes(b.id)));
    setOpenId((id) => (id !== null && ids.includes(id) ? null : id));
    try {
      await api.archiveBriefs(ids);
    } catch (e) {
      setError(message(e));
      void load();
    }
  };

  const closeProgress = useCallback(() => setWatching(null), []);

  const generate = async (kind: Kind, refresh = false) => {
    setBusy(refresh ? 'refresh' : kind);
    setError(null);
    progress.reset();
    setWatching({ kind, error: null });
    try {
      const brief = await api.generateBrief(kind, refresh, progress.onProgress);
      setBriefs((list) => [brief, ...(list ?? [])]);
      setOpenId(brief.id);
    } catch (e) {
      setError(message(e));
      setWatching((w) => (w ? { ...w, error: message(e) } : w));
      reloadQuietly();
    } finally {
      setBusy(null);
    }
  };

  if (!briefs) {
    return error ? <Screen><ErrorNote message={error} /><Button label="Try again" onPress={() => void load()} /></Screen> : <Loading label="Loading your briefs…" />;
  }

  const current = briefs.find((b) => b.id === openId) ?? briefs[0];
  const earlier = briefs.filter((b) => b.id !== current?.id);
  const latest = briefs[0];
  const suggested = kindForHour(new Date().getHours());
  // Evening and night briefs never pull, so a refetch late in the day writes an afternoon brief instead.
  const refetchKind: Kind = suggested === 'evening' || suggested === 'night' ? 'afternoon' : suggested;
  const stale = current === latest && freshness(briefs, new Date()) === 'stale';

  return (
    <Screen maxWidth={PAGE_WIDTH}>
      <BriefProgress
        visible={watching !== null}
        title={watching ? `writing your ${KIND_LABEL[watching.kind].toLowerCase()} brief` : ''}
        steps={progress.steps}
        error={watching?.error ?? null}
        onClose={closeProgress}
      />
      {stale && latest ? <StaleNote brief={latest} generating={generating} /> : null}
      {current ? <FrontPage key={current.id} api={api} plannable={api.canPlan && current === latest && !stale} brief={current} wide={wide} selected={selected} /> : <Text style={{ color: c.muted, fontFamily: F.text, fontSize: 18 }}>No briefs yet. Write your first one below.</Text>}

      {!hasSchedules ? (
        <View style={{ gap: 10 }}>
          <Rule />
          <Text style={{ color: c.text, fontFamily: F.text, fontSize: 16, lineHeight: 24 }}>Want this without asking? Choose a schedule and this phone reminds you, then writes it when you open the reminder.</Text>
          <Button label="Choose a schedule" variant="secondary" onPress={onSchedule} />
        </View>
      ) : null}

      <ErrorNote message={error} />

      <View style={{ gap: 12 }}>
        <Rule strong />
        <Head>new brief</Head>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          {KINDS.map((k) => (
            <View key={k} style={{ flexGrow: 1, flexBasis: wide ? 0 : '45%' }}>
              <Button label={KIND_LABEL[k]} variant={k === suggested ? 'primary' : 'secondary'} busy={busy === k} disabled={busy !== null || generating} onPress={() => void generate(k)} />
            </View>
          ))}
        </View>
        <Text style={{ color: c.muted, fontFamily: F.sans, fontSize: 13, lineHeight: 18 }}>{`${KIND_LABEL[suggested]} fits the time of day, so it's highlighted.`}</Text>
        <Button label="Refetch tools, then write" variant="secondary" busy={busy === 'refresh'} disabled={busy !== null || generating} onPress={() => void generate(refetchKind, true)} />
        <Text style={{ color: c.muted, fontFamily: F.sans, fontSize: 13, lineHeight: 19 }}>
          OS reads each tool once a day and reuses that data, which keeps API use low. Evening and night briefs never pull. Refetch is for when something just changed. Apple Calendar and Reminders are on the phone, so every brief reads them fresh.
        </Text>
      </View>

      {earlier.length ? (
        <View style={{ gap: 4 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <Head>earlier briefs</Head>
            {!confirmAll ? (
              <Pressable accessibilityRole="button" accessibilityLabel={`Delete all ${earlier.length} earlier briefs`} onPress={() => setConfirmAll(true)} style={{ minHeight: 44, justifyContent: 'center' }}>
                <Text style={{ color: c.danger, fontFamily: F.sansMedium, fontSize: 14 }}>delete all</Text>
              </Pressable>
            ) : null}
          </View>
          {confirmAll ? (
            <View accessibilityLiveRegion="polite" style={{ gap: 8, paddingBottom: 8 }}>
              <Text style={{ color: c.text, fontFamily: F.sans, fontSize: 15, lineHeight: 21 }}>
                Delete {earlier.length === 1 ? 'this earlier brief' : `all ${earlier.length} earlier briefs`}? The brief you're reading stays.
              </Text>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <View style={{ flex: 1 }}><Button label="Delete all" variant="danger" onPress={() => void archive(earlier.map((b) => b.id))} /></View>
                <View style={{ flex: 1 }}><Button label="Cancel" variant="secondary" onPress={() => setConfirmAll(false)} /></View>
              </View>
            </View>
          ) : null}
          {earlier.map((b) => {
            const label = `${edition(b.kind)}, ${shortDate(b.createdAt)}, ${clock(b.createdAt)}`;
            return (
              <SwipeRow key={b.id} label={label} onPress={() => setOpenId(b.id)} onDelete={() => void archive([b.id])}>
                <View style={{ flexDirection: 'row', gap: 12, alignItems: 'baseline' }}>
                  <Text style={{ color: c.text, fontFamily: F.sansMedium, fontSize: 16 }}>{edition(b.kind)}</Text>
                  <Text style={{ color: c.muted, fontFamily: F.mono, fontSize: 13 }}>{`${shortDate(b.createdAt)} ${clock(b.createdAt)}`}</Text>
                </View>
              </SwipeRow>
            );
          })}
          <Text style={{ color: c.muted, fontFamily: F.sans, fontSize: 13, lineHeight: 19, paddingTop: 4 }}>Swipe an edition left to delete it.</Text>
        </View>
      ) : null}
    </Screen>
  );
}
