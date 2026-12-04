import { useCallback, useContext, useEffect, useRef, useState, type ComponentRef } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import type { Api } from '../api';
import { GOAL_LIMIT, MAX_GOALS, type Goal } from '../core/big3';
import { RefreshContext } from '../refresh';
import { Button, Card, ErrorNote, F, Loading, R, Screen, display, message, useColors } from '../ui';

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

/** Tap to tick it off, tap again to open it. */
function GoalRow({ api, goal, first, onChange, onError }: { api: Api; goal: Goal; first: boolean; onChange(): Promise<void>; onError(e: string | null): void }) {
  const c = useColors();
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
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={goal.text}
      accessibilityState={{ checked: done }}
      onPress={() => void toggle()}
      style={{ minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 10, borderTopWidth: first ? 0 : 1, borderColor: c.line }}
    >
      <Check done={done} />
      <Text style={{ flex: 1, color: done ? c.muted : c.text, fontFamily: F.text, fontSize: 18, lineHeight: 24, textDecorationLine: done ? 'line-through' : 'none' }}>{goal.text}</Text>
    </Pressable>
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
