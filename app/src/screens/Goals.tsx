import { useCallback, useContext, useEffect, useState } from 'react';
import { AppState, Pressable, Text, View } from 'react-native';
import type { Api } from '../api';
import { promise, shortDay } from '../core/commit';
import { MAX_OPEN, MAX_SAVED, TEXT_LIMIT, type Goal } from '../core/goals';
import { AppleSyncCard, type AppleState } from '../goals/AppleSyncCard';
import { GoalCard, TextButton } from '../goals/GoalCard';
import { GoalForm } from '../goals/GoalForm';
import { RefreshContext } from '../refresh';
import { Button, Card, display, ErrorNote, F, Field, Loading, message, Screen, useColors } from '../ui';

type GoalsView = Awaited<ReturnType<Api['goals']>>;

/**
 * Goals built on necessity: change the circumstances first, so someone is waiting by a day, and
 * then the only question is what must be delivered by it.
 */
export function GoalsScreen({ api }: { api: Api }) {
  const c = useColors();
  const { refreshKey } = useContext(RefreshContext);
  const [view, setView] = useState<GoalsView | null>(null);
  const [saved, setSaved] = useState<string[]>([]);
  const [apple, setApple] = useState<AppleState | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const read = useCallback(async () => {
    try {
      const [next, picks, state] = await Promise.all([api.goals(), api.savedGoals(), api.appleSync()]);
      setView(next);
      setSaved(picks.saved);
      setApple(state);
      setError(null);
    } catch (e) {
      setError(message(e));
    }
  }, [api]);
  /** Shows the goals at once, then again with whatever changed in Apple's apps. */
  const reload = useCallback(async () => {
    await read();
    void api.syncApple().then(read);
  }, [api, read]);
  useEffect(() => {
    void reload();
    const appState = AppState.addEventListener('change', (next) => {
      if (next === 'active') void reload();
    });
    return () => appState.remove();
  }, [reload, refreshKey]);

  /** Whether the step worked; when it didn't, the error is shown. */
  const run = async (step: () => Promise<unknown>) => {
    try {
      await step();
      await reload();
      return true;
    } catch (e) {
      setError(message(e));
      return false;
    }
  };

  if (!view) return error ? <Screen><ErrorNote message={error} /></Screen> : <Loading label="Loading your goals…" />;
  const { open, delivered, earlier, canAdd, live } = view;
  const form = canAdd && (adding || !open.length);

  return (
    <Screen>
      <View style={{ gap: 8 }}>
        <Text accessibilityRole="header" style={{ color: c.text, ...display, fontSize: 42, lineHeight: 42 }}>goals</Text>
        <Text style={{ color: c.ink2, fontFamily: F.text, fontSize: 16, lineHeight: 23 }}>Create circumstances that make the person you want to become necessary.</Text>
      </View>
      <ErrorNote message={error} />

      {open.map((g) => <GoalCard key={g.id} api={api} goal={g} live={live === g.id} reload={reload} />)}

      {form ? (
        <Card>
          <Text accessibilityRole="header" style={{ color: c.text, ...display, fontSize: 28, lineHeight: 31 }}>{open.length ? 'another goal' : 'your first goal'}</Text>
          <GoalForm api={api} goal={null} picks={saved} onCancel={open.length ? () => setAdding(false) : null} onSaved={async () => { setAdding(false); await reload(); }} />
        </Card>
      ) : canAdd ? <Button label="new goal" variant="secondary" onPress={() => setAdding(true)} /> : (
        <Text style={{ color: c.muted, fontFamily: F.sans, fontSize: 14, lineHeight: 20 }}>{`${MAX_OPEN} open goals is the most. Deliver or delete one to add another.`}</Text>
      )}

      {apple ? <AppleSyncCard api={api} state={apple} onState={setApple} reload={reload} /> : null}

      {delivered.length ? (
        <Folded title="delivered" count={delivered.length} startOpen>
          {delivered.map((g) => <DoneRow key={g.id} goal={g} onReopen={canAdd ? () => void run(() => api.setDelivered(g.id, false)) : null} onDelete={() => void run(() => api.deleteGoal(g.id))} />)}
        </Folded>
      ) : null}
      {earlier.length ? (
        <Folded title="earlier" count={earlier.length}>
          {earlier.map((g) => <DoneRow key={g.id} goal={g} onReopen={canAdd ? () => void run(() => api.pickUpGoal(g.id)) : null} onDelete={() => void run(() => api.deleteGoal(g.id))} />)}
        </Folded>
      ) : null}
      <Folded title="saved goals" count={saved.length}>
        {saved.map((w, i) => (
          <View key={w} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, borderTopWidth: 1, borderColor: c.line }}>
            <Text style={{ flex: 1, color: c.text, fontFamily: F.text, fontSize: 16, lineHeight: 22, paddingVertical: 8 }}>{w}</Text>
            <TextButton label="remove" accessibilityLabel={`Remove saved goal: ${w}`} onPress={() => void run(() => api.removeSavedGoal(i))} />
          </View>
        ))}
        {saved.length < MAX_SAVED ? <SaveForLater onSave={(text) => run(() => api.addSavedGoal(text))} /> : (
          <Text style={{ color: c.muted, fontFamily: F.sans, fontSize: 14, lineHeight: 20 }}>{`${MAX_SAVED} saved goals is the most. Remove one to save another.`}</Text>
        )}
      </Folded>
    </Screen>
  );
}

/** A goal kept for later: not open, so it asks for no one and no day yet, and is one tap away in a new goal. */
function SaveForLater({ onSave }: { onSave(text: string): Promise<boolean> }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    if (await onSave(text)) setText('');
    setBusy(false);
  };
  return (
    <View style={{ gap: 8, borderTopWidth: 1, borderColor: useColors().line, paddingTop: 10 }}>
      <Field label="save a goal for later" value={text} onChangeText={setText} maxLength={TEXT_LIMIT} placeholder="Learn German and pass telc B1" autoCapitalize="sentences" returnKeyType="done" onSubmitEditing={() => text.trim() && void save()} />
      <Button label="save for later" variant="secondary" busy={busy} disabled={!text.trim()} onPress={() => void save()} />
    </View>
  );
}

function Folded({ title, count, startOpen = false, children }: { title: string; count: number; startOpen?: boolean; children: React.ReactNode }) {
  const c = useColors();
  const [open, setOpen] = useState(startOpen);
  return (
    <View style={{ gap: 8 }}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${title}, ${count}`} accessibilityState={{ expanded: open }} onPress={() => setOpen((o) => !o)} style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <Text accessibilityRole="header" style={{ color: c.text, ...display, fontSize: 30, lineHeight: 32 }}>{title}</Text>
        <Text style={{ color: c.muted, fontFamily: F.mono, fontSize: 13 }}>{`${count} · ${open ? 'hide' : 'show'}`}</Text>
      </Pressable>
      {open ? children : null}
    </View>
  );
}

/** A finished goal, or one from weeks ago. Deleting asks first. */
function DoneRow({ goal, onReopen, onDelete }: { goal: Goal; onReopen: (() => void) | null; onDelete(): void }) {
  const c = useColors();
  const [confirm, setConfirm] = useState(false);
  const k = goal.commitment;
  return (
    <View style={{ borderTopWidth: 1, borderColor: c.line, paddingTop: 10 }}>
      <Text style={{ color: goal.deliveredAt ? c.text : c.muted, fontFamily: F.text, fontSize: 16, lineHeight: 22 }}>{`${goal.deliveredAt ? '✓  ' : ''}${goal.text}`}</Text>
      {k ? <Text style={{ color: c.muted, fontFamily: F.sans, fontSize: 13, lineHeight: 19 }}>{`${promise(k.what, k.who)} · ${shortDay(k.by)}`}</Text> : null}
      <View style={{ flexDirection: 'row', gap: 20 }}>
        {confirm ? (
          <>
            <TextButton label="delete for good" tone="danger" accessibilityLabel={`Delete ${goal.text} for good`} onPress={onDelete} />
            <TextButton label="cancel" onPress={() => setConfirm(false)} />
          </>
        ) : (
          <>
            {onReopen ? <TextButton label={goal.deliveredAt ? 'reopen' : 'pick it up'} accessibilityLabel={`${goal.deliveredAt ? 'Reopen' : 'Pick up'} ${goal.text}`} onPress={onReopen} /> : null}
            <TextButton label="delete" tone="danger" accessibilityLabel={`Delete ${goal.text}`} onPress={() => setConfirm(true)} />
          </>
        )}
      </View>
    </View>
  );
}
