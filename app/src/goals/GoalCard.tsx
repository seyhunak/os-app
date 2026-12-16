import { useEffect, useState } from 'react';
import { Platform, Pressable, Share, Text, TextInput, View } from 'react-native';
import type { Api } from '../api';
import { daysLeft, draftMessage, dueIn, promise, shortDay } from '../core/commit';
import { dueDay, addDays, localDay, MAX_DELIVERABLES, noteText, TEXT_LIMIT, type Deliverable, type Goal } from '../core/goals';
import { canGoLive } from '../glance';
import { canEmail, emailDraft } from '../mail';
import { deadlineShowing, liveSupported, startDeadline } from '../widgets';
import { Button, Card, Chip, display, ErrorNote, F, message, R, useColors } from '../ui';
import { DayPicker, GoalForm } from './GoalForm';

/** Runs a change, shows what went wrong, and reloads. */
export type Act = (step: () => Promise<unknown>) => Promise<boolean>;

export function TextButton({ label, onPress, tone, accessibilityLabel }: { label: string; onPress(): void; tone?: 'danger' | 'accent'; accessibilityLabel?: string }) {
  const c = useColors();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} onPress={onPress} style={{ minHeight: 44, justifyContent: 'center' }}>
      <Text style={{ color: tone === 'danger' ? c.danger : tone === 'accent' ? c.accent : c.text, fontFamily: F.sansMedium, fontSize: 14 }}>{label}</Text>
    </Pressable>
  );
}

function Check({ done }: { done: boolean }) {
  const c = useColors();
  return (
    <View style={{ width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: done ? c.accent : c.line2, backgroundColor: done ? c.accent : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
      {done ? <Text style={{ color: c.onAccent, fontFamily: F.sansBold, fontSize: 13, lineHeight: 15 }}>✓</Text> : null}
    </View>
  );
}

/** Writes or changes one deliverable, with a day of its own if it needs one before the deadline. */
function DeliverableEditor({ goal, item, act, api, onClose }: { goal: Goal; item: Deliverable | null; act: Act; api: Api; onClose(): void }) {
  const c = useColors();
  const [text, setText] = useState(item?.text ?? '');
  const [due, setDue] = useState<string | null>(item?.due ?? null);
  const [busy, setBusy] = useState(false);
  const today = localDay(new Date());
  const by = goal.commitment?.by ?? null;
  const before = by ? [addDays(by, -2), addDays(by, -1)].filter((d) => d >= today) : [];
  /** `value` is what the keyboard submitted, which can be ahead of `text` by a letter. */
  const save = async (value = text) => {
    if (!value.trim()) return;
    if (item) {
      if (busy) return;
      setBusy(true);
      const saved = await act(() => api.updateDeliverable(item.id, { text: value, due }));
      setBusy(false);
      if (saved) onClose();
      return;
    }
    // Adding stays open and clears at once, so several can be typed in a row.
    setText('');
    setDue(null);
    if (await act(() => api.addDeliverable(goal.id, value, due))) return;
    setText((t) => t || value);
    setDue((d) => d ?? due);
  };
  return (
    <View style={{ gap: 8, paddingVertical: 8 }}>
      <TextInput
        accessibilityLabel="What you must deliver"
        autoFocus
        value={text}
        onChangeText={setText}
        maxLength={TEXT_LIMIT}
        returnKeyType="done"
        submitBehavior="submit"
        onSubmitEditing={(e) => void save(e.nativeEvent.text)}
        placeholder="Record the walkthrough"
        placeholderTextColor={c.muted}
        style={{ minHeight: 48, borderWidth: 1, borderColor: c.line2, borderRadius: R.control, backgroundColor: c.bg, paddingHorizontal: 14, color: c.text, fontFamily: F.text, fontSize: 16 }}
      />
      <Text style={{ color: c.muted, fontFamily: F.mono, fontSize: 12 }}>{due ? `by ${shortDay(due)}` : by ? `by the deadline, ${shortDay(by)}` : 'by the deadline'}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Chip label="deadline" selected={!due} onPress={() => setDue(null)} />
        <DayPicker day={due ?? by} onDay={setDue} days={before} min={today} />
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}><Button label={item ? 'save' : 'add'} busy={busy} disabled={!text.trim()} onPress={() => void save()} /></View>
        <View style={{ flex: 1 }}><Button label={item ? 'cancel' : 'done'} variant="secondary" disabled={busy} onPress={onClose} /></View>
      </View>
      {item ? <TextButton label="remove" tone="danger" accessibilityLabel={`Remove ${item.text}`} onPress={() => void act(() => api.removeDeliverable(item.id)).then((ok) => ok && onClose())} /> : null}
    </View>
  );
}

function DeliverableRow({ goal, item, act, api }: { goal: Goal; item: Deliverable; act: Act; api: Api }) {
  const c = useColors();
  const [editing, setEditing] = useState(false);
  if (editing) return <DeliverableEditor goal={goal} item={item} act={act} api={api} onClose={() => setEditing(false)} />;
  const done = item.doneAt !== null;
  const after = Boolean(item.due && goal.commitment && item.due > goal.commitment.by);
  const overdue = !done && Boolean(item.due && item.due < localDay(new Date()));
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={item.text}
        accessibilityState={{ checked: done }}
        onPress={() => void act(() => api.setDeliverableDone(item.id, !done))}
        style={{ flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 12 }}
      >
        <Check done={done} />
        <View style={{ flex: 1, paddingVertical: 6 }}>
          <Text style={{ color: done ? c.muted : c.text, fontFamily: F.text, fontSize: 16, lineHeight: 22, textDecorationLine: done ? 'line-through' : 'none' }}>{item.text}</Text>
          {item.due ? <Text style={{ color: !done && (after || overdue) ? c.danger : c.muted, fontFamily: F.mono, fontSize: 12, lineHeight: 17 }}>{`${shortDay(item.due)}${after ? ' · after the deadline' : ''}`}</Text> : null}
        </View>
      </Pressable>
      <TextButton label="edit" accessibilityLabel={`Edit ${item.text}`} onPress={() => setEditing(true)} />
    </View>
  );
}

/**
 * The person hasn't been told, or was told a day that has since moved. OS drafts the message and the
 * share sheet hands it to the user's own apps: nothing leaves until they send it. Mail says when
 * it was sent, so then it's marked as sent too.
 */
function Draft({ goal, act, api }: { goal: Goal; act: Act; api: Api }) {
  const c = useColors();
  const k = goal.commitment!;
  const [email, setEmail] = useState(false);
  useEffect(() => { void canEmail().then(setEmail); }, []);
  return (
    <View style={{ gap: 10, backgroundColor: c.deep, borderRadius: R.control, padding: 12 }}>
      <Text style={{ color: c.danger, fontFamily: F.sansMedium, fontSize: 14, lineHeight: 20 }}>{goal.movedInCalendar ? `You moved this to ${shortDay(k.by)}. Tell ${k.who}.` : `${k.who} doesn't know yet.`}</Text>
      <Text style={{ color: c.text, fontFamily: F.text, fontSize: 15, lineHeight: 21 }}>{draftMessage(k)}</Text>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {email ? <View style={{ flex: 1 }}><Button label="email it" onPress={() => void act(async () => { if (await emailDraft(k)) await api.markCommitmentSent(goal.id, true); })} /></View> : null}
        <View style={{ flex: 1 }}><Button label="share draft" variant={email ? 'secondary' : 'primary'} onPress={() => void Share.share({ message: draftMessage(k) }).catch(() => undefined)} /></View>
        {email ? null : <View style={{ flex: 1 }}><Button label="i sent it" variant="secondary" onPress={() => void act(() => api.markCommitmentSent(goal.id, true))} /></View>}
      </View>
      {email ? <TextButton label="i sent it another way" onPress={() => void act(() => api.markCommitmentSent(goal.id, true))} /> : null}
      <Text style={{ color: c.muted, fontFamily: F.sans, fontSize: 13, lineHeight: 18 }}>OS only drafts it. You send it from your own Messages or Mail.</Text>
    </View>
  );
}

/** One open goal: who you become, who is waiting and until when, and what must be delivered by then. */
export function GoalCard({ api, goal, live, reload }: { api: Api; goal: Goal; live: boolean; reload(): Promise<void> }) {
  const c = useColors();
  const [mode, setMode] = useState<'view' | 'edit' | 'add' | 'delete'>('view');
  const [error, setError] = useState<string | null>(null);
  const act: Act = async (step) => {
    try {
      await step();
      setError(null);
      await reload();
      return true;
    } catch (e) {
      setError(message(e));
      return false;
    }
  };
  const k = goal.commitment;
  const now = new Date();
  const late = k ? daysLeft(k.by, now) < 0 : false;
  const items = goal.deliverables.filter((d) => !d.hidden);
  const hidden = goal.deliverables.filter((d) => d.hidden);
  // It can also have been swiped away on the Lock Screen, or ended by iOS.
  const showing = live && deadlineShowing();
  const head = <Text accessibilityRole="header" style={{ color: c.text, ...display, fontSize: 28, lineHeight: 31 }}>{goal.text}</Text>;

  if (mode === 'edit') {
    return (
      <Card>
        <GoalForm api={api} goal={goal} onCancel={() => setMode('view')} onSaved={async () => { setMode('view'); await reload(); }} />
      </Card>
    );
  }
  return (
    <Card>
      <View style={{ gap: 6 }}>
        {head}
        {k ? (
          <>
            <Text style={{ color: c.ink2, fontFamily: F.text, fontSize: 17, lineHeight: 24 }}>{promise(k.what, k.who)}</Text>
            <Text style={{ color: daysLeft(k.by, now) <= 2 ? c.danger : c.cool, fontFamily: F.monoMedium, fontSize: 14, lineHeight: 20 }}>{`${shortDay(k.by)} · ${dueIn(k.by, now)}`}</Text>
          </>
        ) : <TextButton label="no one's expecting this yet · make it necessary" tone="accent" onPress={() => setMode('edit')} />}
        {!k && goal.day ? <Text style={{ color: c.muted, fontFamily: F.monoMedium, fontSize: 14, lineHeight: 20 }}>{shortDay(goal.day)}</Text> : null}
        {goal.event === 'removed' && dueDay(goal) ? <TextButton label="removed from Calendar · put it back" onPress={() => void act(() => api.putBackEvent(goal.id))} /> : null}
        {goal.reminder === 'removed' ? <TextButton label="removed from Reminders · put it back" onPress={() => void act(() => api.putBackReminder(goal.id))} /> : null}
      </View>

      {k && !k.sentAt && !late ? <Draft goal={goal} act={act} api={api} /> : null}

      {k ? (
        <View style={{ gap: 2 }}>
          <Text style={{ color: c.text, fontFamily: F.sansMedium, fontSize: 15, lineHeight: 22 }}>What must I deliver by the deadline?</Text>
          {items.map((d) => <DeliverableRow key={d.id} goal={goal} item={d} act={act} api={api} />)}
          {hidden.map((d) => (
            <View key={d.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Text style={{ flex: 1, color: c.muted, fontFamily: F.sans, fontSize: 14, lineHeight: 20 }}>{`${d.text} · removed in Reminders`}</Text>
              <TextButton label="undo" accessibilityLabel={`Bring back ${d.text}`} onPress={() => void act(() => api.restoreDeliverable(d.id))} />
            </View>
          ))}
          {mode === 'add' && items.length < MAX_DELIVERABLES ? <DeliverableEditor goal={goal} item={null} act={act} api={api} onClose={() => setMode('view')} />
            : items.length < MAX_DELIVERABLES ? <TextButton label="+ add" tone="accent" accessibilityLabel="Add something to deliver" onPress={() => setMode('add')} /> : null}
        </View>
      ) : null}

      <ErrorNote message={error} />
      {mode === 'delete' ? (
        <View accessibilityLiveRegion="polite" style={{ gap: 8 }}>
          <Text style={{ color: c.text, fontFamily: F.sans, fontSize: 15, lineHeight: 21 }}>Delete this goal and everything in it? Its event and reminders in Apple's apps go too, even ones you added there.</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}><Button label="delete" variant="danger" onPress={() => void act(() => api.deleteGoal(goal.id))} /></View>
            <View style={{ flex: 1 }}><Button label="cancel" variant="secondary" onPress={() => setMode('view')} /></View>
          </View>
        </View>
      ) : (
        <>
          {late ? <Text style={{ color: c.ink2, fontFamily: F.text, fontSize: 15, lineHeight: 21 }}>{`The deadline has passed. Did ${k!.who} get it?`}</Text> : null}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}><Button label="delivered" variant={late || (items.length > 0 && items.every((d) => d.doneAt)) ? 'primary' : 'secondary'} onPress={() => void act(() => api.setDelivered(goal.id, true))} /></View>
            {late ? <View style={{ flex: 1 }}><Button label="set a new day" variant="secondary" onPress={() => setMode('edit')} /></View> : null}
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 20 }}>
            {k?.sentAt ? <TextButton label="share" accessibilityLabel={`Share the message to ${k.who} again`} onPress={() => void Share.share({ message: draftMessage(k) }).catch(() => undefined)} /> : null}
            <TextButton label={Platform.OS === 'ios' ? 'share to notes' : 'share as text'} onPress={() => void Share.share({ message: noteText(goal) }).catch(() => undefined)} />
            {showing ? <TextButton label="take off lock screen" onPress={() => void act(() => api.setLiveGoal(null))} />
              : liveSupported && canGoLive(goal, now) ? <TextButton label="show on lock screen" onPress={() => void act(async () => { await startDeadline(goal); await api.setLiveGoal(goal.id); })} /> : null}
            <TextButton label="edit" accessibilityLabel={`Edit ${goal.text}`} onPress={() => setMode('edit')} />
            <TextButton label="delete" tone="danger" accessibilityLabel={`Delete ${goal.text}`} onPress={() => setMode('delete')} />
          </View>
        </>
      )}
    </Card>
  );
}
