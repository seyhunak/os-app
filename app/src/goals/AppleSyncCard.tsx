import { useState } from 'react';
import { Linking, Text, View } from 'react-native';
import type { Api } from '../api';
import { Button, Card, display, ErrorNote, F, message, useColors } from '../ui';
import { TextButton } from './GoalCard';

export type AppleState = Awaited<ReturnType<Api['appleSync']>>;

/** Keeps goals in Apple Calendar and Reminders, both ways. Off until it's asked for. */
export function AppleSyncCard({ api, state, onState, reload }: { api: Api; state: AppleState; onState(state: AppleState): void; reload(): Promise<void> }) {
  const c = useColors();
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = async (on: boolean, remove = false) => {
    setBusy(true);
    try {
      const next = await api.setAppleSync(on, remove);
      setError(null);
      setLeaving(false);
      onState(next);
      await reload();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  if (!state.supported) return null;
  const denied = (['calendar', 'reminders'] as const).filter((s) => state.access[s] === 'denied');
  const names = denied.map((s) => (s === 'calendar' ? 'Calendar' : 'Reminders')).join(' and ');
  const text = { color: c.ink2, fontFamily: F.text, fontSize: 15, lineHeight: 22 } as const;
  return (
    <Card>
      <Text accessibilityRole="header" style={{ color: c.text, ...display, fontSize: 26, lineHeight: 28 }}>{state.on ? 'in calendar and reminders' : 'keep it where you look'}</Text>
      <Text style={text}>
        {state.on
          ? 'Goals and what you must deliver are in Apple Reminders, and deadlines in Apple Calendar. Tick, rename or move them in either place. Add a reminder to the OS list, or an event to the OS calendar, and it becomes a goal.'
          : 'Keep goals and what you must deliver in Apple Reminders, and deadlines in Apple Calendar. Tick, rename or move them in either place.'}
      </Text>
      <Text style={{ color: c.muted, fontFamily: F.sans, fontSize: 13, lineHeight: 19 }}>OS uses a calendar and a list of its own, and never changes your others. With iCloud on, they go to your iCloud, names included.</Text>
      {denied.length ? (
        <View style={{ gap: 4 }}>
          <Text style={{ color: c.danger, fontFamily: F.sans, fontSize: 14, lineHeight: 20 }}>{`OS isn't allowed to use ${names}, so ${denied.length > 1 ? 'nothing is' : 'that half isn\'t'} synced.`}</Text>
          <TextButton label="open settings" onPress={() => void Linking.openSettings()} />
        </View>
      ) : null}
      {state.problems.map((p) => <Text key={p} style={{ color: c.danger, fontFamily: F.sans, fontSize: 14, lineHeight: 20 }}>{p}</Text>)}
      <ErrorNote message={error} />
      {!state.on ? <Button label="turn on" variant="secondary" busy={busy} onPress={() => void set(true)} />
        : leaving ? (
          <View accessibilityLiveRegion="polite" style={{ gap: 8 }}>
            <Text style={text}>Keep what OS added to Calendar and Reminders, or remove it? Anything you added there yourself stays, and so do the OS calendar and list.</Text>
            <Button label="turn off and keep it" variant="secondary" busy={busy} onPress={() => void set(false)} />
            <Button label="turn off and remove it" variant="danger" disabled={busy} onPress={() => void set(false, true)} />
            <TextButton label="cancel" onPress={() => setLeaving(false)} />
          </View>
        ) : <TextButton label="turn off" onPress={() => setLeaving(true)} />}
    </Card>
  );
}
