import { useCallback, useContext, useEffect, useRef, useState, type ComponentRef } from 'react';
import { Pressable, Share, Text, TextInput, View } from 'react-native';
import type { Api } from '../api';
import { addDays, GOAL_LIMIT, localDay, MAX_GOALS, weekStartOf, type Goal } from '../core/big3';
import { daysLeft, draftMessage, dueIn, nextFriday, shortDay, WHAT_LIMIT, WHO_LIMIT } from '../core/commit';
import { RefreshContext } from '../refresh';
import { Button, Card, Chip, ErrorNote, F, Field, Loading, R, Screen, display, message, useColors } from '../ui';

type GoalsView = Awaited<ReturnType<Api['goals']>>;

const shortDate = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

/** The Weekly Big 3: up to three goals for the week, ticked off when they're done. */
export function GoalsScreen({ api }: { api: Api }) {
  const c = useColors();
  const { refreshKey } = useContext(RefreshContext);
  const [view, setView] = useState<GoalsView | null>(null);
  const [saved, setSaved] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [next, picks] = await Promise.all([api.goals(), api.savedGoals()]);
      setView(next);
      setSaved(picks.saved);
      setError(null);
    } catch (e) {
      setError(message(e));
    }
  }, [api]);
  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  if (!view) return error ? <Screen><ErrorNote message={error} /></Screen> : <Loading label="Loading your goals…" />;
  const { goals, carryOver, past } = view;
  const done = goals.filter((g) => g.doneAt).length;
  const showEditor = editing || !goals.length;

  return (
    <Screen>
      <ErrorNote message={error} />
      <Card>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text style={{ color: c.muted, fontFamily: F.mono, fontSize: 13 }}>
            {goals.length ? `week of ${shortDate(view.weekStart)} · ${done}/${goals.length} done` : `week of ${shortDate(view.weekStart)}`}
          </Text>
          {goals.length && !editing ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Edit this week's goals" onPress={() => setEditing(true)} style={{ minHeight: 44, justifyContent: 'center' }}>
              <Text style={{ color: c.text, fontFamily: F.sansMedium, fontSize: 14 }}>edit</Text>
            </Pressable>
          ) : null}
        </View>
        <Text accessibilityRole="header" style={{ color: c.text, ...display, fontSize: 36, lineHeight: 38 }}>this week's big 3</Text>
        {showEditor ? (
          <Editor
            api={api}
            initial={goals.map((g) => g.text)}
            saved={[...carryOver.map((g) => g.text), ...saved]}
            onCancel={goals.length ? () => setEditing(false) : null}
            onSaved={async () => {
              setEditing(false);
              await load();
            }}
          />
        ) : (
          <View>
            {goals.map((g, i) => <GoalRow key={g.id} api={api} goal={g} first={i === 0} onChange={load} onError={setError} />)}
          </View>
        )}
      </Card>

      {carryOver.length && goals.length < MAX_GOALS && !showEditor ? <CarryOver api={api} goals={carryOver} room={MAX_GOALS - goals.length} onDone={load} /> : null}

      {past.length ? (
        <View style={{ gap: 10 }}>
          <Text accessibilityRole="header" style={{ color: c.text, ...display, fontSize: 30, lineHeight: 32 }}>past weeks</Text>
          {past.map((w) => <PastWeek key={w.weekStart} weekStart={w.weekStart} goals={w.goals} />)}
        </View>
      ) : null}

      {saved.length ? <SavedGoals api={api} saved={saved} onChange={setSaved} /> : null}
    </Screen>
  );
}

/** Three lines, the return key moves to the next. Last week's open goals and saved goals fill the next empty line. */
function Editor({ api, initial, saved, onCancel, onSaved }: { api: Api; initial: string[]; saved: string[]; onCancel: (() => void) | null; onSaved(): Promise<void> }) {
  const c = useColors();
  const [lines, setLines] = useState(() => Array.from({ length: MAX_GOALS }, (_, i) => initial[i] ?? ''));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputs = useRef<Array<ComponentRef<typeof TextInput> | null>>([]);
  const set = (i: number, text: string) => setLines((l) => l.map((x, j) => (j === i ? text : x)));
  const taken = new Set(lines.map((l) => l.trim().toLowerCase()));
  const picks = [...new Map(saved.map((s) => [s.toLowerCase(), s])).values()].filter((s) => !taken.has(s.toLowerCase()));
  const pick = (text: string) => {
    const empty = lines.findIndex((l) => !l.trim());
    if (empty >= 0) set(empty, text);
  };
  const save = async () => {
    setBusy(true);
    try {
      await api.saveGoals(lines);
      setError(null);
      await onSaved();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={{ gap: 10 }}>
      <Text style={{ color: c.ink2, fontFamily: F.text, fontSize: 16, lineHeight: 23 }}>Up to three things you want done by Sunday. Every brief ranks your day against them.</Text>
      {lines.map((line, i) => (
        <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Text style={{ width: 18, color: c.muted, fontFamily: F.mono, fontSize: 15 }}>{i + 1}</Text>
          <TextInput
            ref={(el) => {
              inputs.current[i] = el;
            }}
            accessibilityLabel={`Goal ${i + 1}`}
            value={line}
            onChangeText={(t) => set(i, t)}
            maxLength={GOAL_LIMIT}
            autoFocus={i === 0 && !initial.length}
            returnKeyType={i < MAX_GOALS - 1 ? 'next' : 'done'}
            submitBehavior={i < MAX_GOALS - 1 ? 'submit' : 'blurAndSubmit'}
            onSubmitEditing={() => (i < MAX_GOALS - 1 ? inputs.current[i + 1]?.focus() : undefined)}
            placeholder={i === 0 ? 'Ship the beta to 20 testers' : 'Optional'}
            placeholderTextColor={c.muted}
            style={{ flex: 1, minHeight: 48, borderWidth: 1, borderColor: c.line2, borderRadius: R.control, backgroundColor: c.bg, paddingHorizontal: 14, color: c.text, fontFamily: F.text, fontSize: 16 }}
          />
        </View>
      ))}
      {picks.length && lines.some((l) => !l.trim()) ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {picks.map((p) => (
            <Pressable key={p} accessibilityRole="button" accessibilityLabel={`Add saved goal: ${p}`} onPress={() => pick(p)} style={{ minHeight: 36, justifyContent: 'center', paddingHorizontal: 12, borderRadius: R.chip, borderWidth: 1, borderColor: c.line2 }}>
              <Text style={{ color: c.text, fontFamily: F.sans, fontSize: 14 }}>{`+ ${p}`}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <ErrorNote message={error} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Button label="save" busy={busy} disabled={!lines.some((l) => l.trim())} onPress={() => void save()} />
        </View>
        {onCancel ? (
          <View style={{ flex: 1 }}>
            <Button label="cancel" variant="secondary" disabled={busy} onPress={onCancel} />
          </View>
        ) : null}
      </View>
    </View>
  );
}

function Check({ done }: { done: boolean }) {
  const c = useColors();
  return (
    <View style={{ width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: done ? c.accent : c.line2, backgroundColor: done ? c.accent : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
      {done ? <Text style={{ color: c.onAccent, fontFamily: F.sansBold, fontSize: 14, lineHeight: 16 }}>✓</Text> : null}
    </View>
  );
}

/** Tap to tick it off, tap again to open it. Below it, who outside is expecting it. */
function GoalRow({ api, goal, first, onChange, onError }: { api: Api; goal: Goal; first: boolean; onChange(): Promise<void>; onError(e: string | null): void }) {
  const c = useColors();
  const [open, setOpen] = useState(false);
  const done = goal.doneAt !== null;
  const toggle = async () => {
    try {
      await api.setGoalDone(goal.id, !done);
      onError(null);
      await onChange();
    } catch (e) {
      onError(message(e));
    }
  };
  return (
    <View style={{ paddingVertical: 10, borderTopWidth: first ? 0 : 1, borderColor: c.line, gap: 6 }}>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={goal.text}
        accessibilityState={{ checked: done }}
        onPress={() => void toggle()}
        style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 14 }}
      >
        <Check done={done} />
        <Text style={{ flex: 1, color: done ? c.muted : c.text, fontFamily: F.text, fontSize: 18, lineHeight: 24, textDecorationLine: done ? 'line-through' : 'none' }}>{goal.text}</Text>
      </Pressable>
      {done ? (
        goal.commitment ? <Text style={{ marginLeft: 40, color: c.muted, fontFamily: F.mono, fontSize: 12 }}>{`${goal.commitment.who} · ${shortDay(goal.commitment.by)}`}</Text> : null
      ) : open ? (
        <CommitmentEditor
          api={api}
          goal={goal}
          onClose={() => setOpen(false)}
          onChange={onChange}
        />
      ) : (
        <CommitmentLine goal={goal} onPress={() => setOpen(true)} />
      )}
    </View>
  );
}

/** What makes the goal necessary: no one yet, a draft not sent, or someone waiting on a day. */
function CommitmentLine({ goal, onPress }: { goal: Goal; onPress(): void }) {
  const c = useColors();
  const k = goal.commitment;
  const now = new Date();
  // Two days out or less, the same point at which briefs put it first.
  const urgent = Boolean(k?.sentAt) && daysLeft(k!.by, now) <= 2;
  const [text, color] = !k
    ? ["no one's expecting this yet · make it necessary", c.accent]
    : !k.sentAt
      ? [`drafted: ${k.what} — ${k.who}, ${shortDay(k.by)} · not sent`, c.danger]
      : [`${k.who} · ${shortDay(k.by)} · ${dueIn(k.by, now)}`, urgent ? c.danger : c.ink2];
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Commitment for ${goal.text}: ${text}`} onPress={onPress} style={{ marginLeft: 40, minHeight: 32, justifyContent: 'center' }}>
      <Text style={{ color, fontFamily: F.mono, fontSize: 13, lineHeight: 18 }}>{text}</Text>
    </Pressable>
  );
}

/**
 * Who will see it, what they'll see, and the day. OS drafts the message; the share sheet hands it
 * to the user's own Messages or Mail, and nothing leaves until they send it.
 */
function CommitmentEditor({ api, goal, onClose, onChange }: { api: Api; goal: Goal; onClose(): void; onChange(): Promise<void> }) {
  const c = useColors();
  const k = goal.commitment;
  const [who, setWho] = useState(k?.who ?? '');
  const [what, setWhat] = useState(k?.what ?? '');
  const [by, setBy] = useState(k?.by ?? '');
  const [shared, setShared] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (k) return;
    api.suggestCommitment(goal.id).then((s) => {
      setWhat((w) => w || s.what);
      setBy((b) => b || s.by);
    }, () => undefined);
  }, [api, goal.id, k]);

  const now = new Date();
  const today = localDay(now);
  const friday = nextFriday(now);
  const monday = addDays(weekStartOf(now), 7);
  const days = [...new Map([[friday, 'Fri'], [monday, 'next Mon'], [addDays(friday, 7), 'next Fri']])];
  const changed = !k || k.who !== who.trim() || k.what !== what.trim() || k.by !== by;
  const sent = Boolean(k?.sentAt) && !changed;

  const run = async (step: () => Promise<void>) => {
    setBusy(true);
    try {
      await step();
      setError(null);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    if (changed) await api.setCommitment(goal.id, { who, what, by });
  };
  const share = () => run(async () => {
    await save();
    const result = await Share.share({ message: draftMessage({ who, what, by }) });
    if (result.action === Share.sharedAction) setShared(true);
    await onChange();
  });
  const markSent = () => run(async () => {
    await save();
    await api.markCommitmentSent(goal.id, true);
    await onChange();
    onClose();
  });
  const remove = () => run(async () => {
    await api.clearCommitment(goal.id);
    await onChange();
    onClose();
  });

  return (
    <View style={{ marginLeft: 40, gap: 10, paddingTop: 4 }}>
      <Text style={{ color: c.ink2, fontFamily: F.text, fontSize: 15, lineHeight: 21 }}>
        Who could you promise this to? Once someone is waiting, the question stops being "am I ready?" and becomes "what has to be ready by then?"
      </Text>
      <Field label="who" value={who} onChangeText={setWho} maxLength={WHO_LIMIT} placeholder="Ana, my team, the Thursday meetup" autoCapitalize="words" />
      <Field label="I'd like to…" value={what} onChangeText={setWhat} maxLength={WHAT_LIMIT} placeholder="show you a working demo" />
      <View style={{ gap: 6 }}>
        <Text style={{ color: c.muted, fontFamily: F.mono, fontSize: 12 }}>{by ? `by ${shortDay(by)}` : 'by'}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {days.map(([day, label]) => <Chip key={day} label={`${label} ${shortDay(day).slice(4)}`} selected={by === day} onPress={() => setBy(day)} />)}
          <Chip label="− day" selected={false} accessibilityLabel="One day earlier" onPress={() => by && addDays(by, -1) >= today && setBy(addDays(by, -1))} />
          <Chip label="+ day" selected={false} accessibilityLabel="One day later" onPress={() => setBy(addDays(by || today, 1))} />
        </View>
      </View>
      {who.trim() && what.trim() && by ? (
        <View style={{ backgroundColor: c.card, borderRadius: R.control, padding: 12 }}>
          <Text style={{ color: c.text, fontFamily: F.text, fontSize: 15, lineHeight: 21 }}>{draftMessage({ who, what, by })}</Text>
        </View>
      ) : null}
      <Text style={{ color: c.muted, fontFamily: F.sans, fontSize: 13, lineHeight: 18 }}>
        {shared ? 'Sent it? Tap "i sent it" so briefs plan back from the day.' : 'OS only drafts it. You send it from your own Messages or Mail.'}
      </Text>
      <ErrorNote message={error} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Button label={sent ? 'share again' : 'share draft'} variant={sent ? 'secondary' : 'primary'} busy={busy} disabled={!who.trim() || !what.trim() || !by} onPress={() => void share()} />
        </View>
        {!sent ? (
          <View style={{ flex: 1 }}>
            <Button label="i sent it" variant="secondary" disabled={busy || !who.trim() || !what.trim() || !by} onPress={() => void markSent()} />
          </View>
        ) : null}
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Button label={changed && k ? 'cancel changes' : 'close'} variant="secondary" disabled={busy} onPress={onClose} />
        </View>
        {k ? (
          <View style={{ flex: 1 }}>
            <Button label="remove" variant="danger" disabled={busy} onPress={() => void remove()} />
          </View>
        ) : null}
      </View>
    </View>
  );
}

function CarryOver({ api, goals, room, onDone }: { api: Api; goals: Goal[]; room: number; onDone(): Promise<void> }) {
  const c = useColors();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const carry = async () => {
    setBusy(true);
    try {
      await api.carryOver();
      await onDone();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  const moving = goals.slice(0, room);
  return (
    <Card>
      <Text accessibilityRole="header" style={{ color: c.text, ...display, fontSize: 26, lineHeight: 28 }}>left from last week</Text>
      {goals.map((g) => <Text key={g.id} style={{ color: c.ink2, fontFamily: F.text, fontSize: 16, lineHeight: 23 }}>{`○  ${g.text}`}</Text>)}
      <ErrorNote message={error} />
      <Button label={moving.length === 1 ? 'carry it over' : `carry ${moving.length === goals.length ? 'them' : moving.length} over`} variant="secondary" busy={busy} onPress={() => void carry()} />
    </Card>
  );
}

function PastWeek({ weekStart, goals }: { weekStart: string; goals: Goal[] }) {
  const c = useColors();
  const done = goals.filter((g) => g.doneAt).length;
  return (
    <View style={{ borderTopWidth: 1, borderColor: c.line, paddingTop: 10, gap: 4 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
        <Text style={{ color: c.muted, fontFamily: F.mono, fontSize: 12 }}>{shortDate(weekStart)}</Text>
        <Text style={{ color: done === goals.length ? c.accent : c.muted, fontFamily: F.mono, fontSize: 12 }}>{`${done}/${goals.length}`}</Text>
      </View>
      {goals.map((g) => (
        <Text key={g.id} style={{ color: g.doneAt ? c.text : c.muted, fontFamily: F.text, fontSize: 15, lineHeight: 21 }}>{`${g.doneAt ? '✓' : '○'}  ${g.text}`}</Text>
      ))}
    </View>
  );
}

/** Earlier goals, kept as picks for the editor. Remove the ones you're done with. */
function SavedGoals({ api, saved, onChange }: { api: Api; saved: string[]; onChange(saved: string[]): void }) {
  const c = useColors();
  const [error, setError] = useState<string | null>(null);
  const remove = async (i: number) => {
    try {
      onChange((await api.removeSavedGoal(i)).saved);
      setError(null);
    } catch (e) {
      setError(message(e));
    }
  };
  return (
    <View style={{ gap: 10 }}>
      <Text accessibilityRole="header" style={{ color: c.text, ...display, fontSize: 30, lineHeight: 32 }}>saved goals</Text>
      <Text style={{ color: c.muted, fontFamily: F.sans, fontSize: 14, lineHeight: 20 }}>Your earlier goals. Tap one in the editor to add it to a week.</Text>
      {saved.map((w, i) => (
        <View key={w} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, borderTopWidth: 1, borderColor: c.line, paddingTop: 8 }}>
          <Text style={{ flex: 1, color: c.text, fontFamily: F.text, fontSize: 16, lineHeight: 22 }}>{w}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={`Remove saved goal: ${w}`} onPress={() => void remove(i)} style={{ minHeight: 44, justifyContent: 'center' }}>
            <Text style={{ color: c.muted, fontFamily: F.sansMedium, fontSize: 14 }}>remove</Text>
          </Pressable>
        </View>
      ))}
      <ErrorNote message={error} />
    </View>
  );
}
