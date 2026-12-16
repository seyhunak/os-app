import { useEffect, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import type { Api } from './api';
import { backgroundAllowed, scheduleBackground } from './background';
import { lockKey } from './device';
import { Button, ErrorNote, F, message, useColors } from './ui';

/** Reading tools while the app is closed. Off until it's asked for, since the key must then be readable while the phone is locked. */
export function BackgroundSection({ api, on, onChanged }: { api: Api; on: boolean; onChanged(): void }) {
  const c = useColors();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [allowed, setAllowed] = useState(true);
  useEffect(() => { void backgroundAllowed().then(setAllowed); }, [on]);
  const set = async (next: boolean) => {
    setBusy(true);
    try {
      await scheduleBackground(next);
      await api.setBackgroundRefresh(next);
      lockKey(next);
      setError(null);
      onChanged();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={{ gap: 10 }}>
      <Text style={{ color: c.ink2, fontFamily: F.text, fontSize: 15, lineHeight: 22 }}>
        OS can read your tools from 5:00 while it's closed, so the day's first brief starts sooner. iOS picks the time, and may skip a day. The brief itself is still written when you open OS.
      </Text>
      <Text style={{ color: c.muted, fontFamily: F.sans, fontSize: 13, lineHeight: 19 }}>
        Tools are read once a day, so that brief uses what was there when they were read. Refetch gets the latest. While this is on, OS can use your Composio key when the phone is locked.
      </Text>
      {on && !allowed ? (
        <>
          <Text style={{ color: c.danger, fontFamily: F.sans, fontSize: 14, lineHeight: 20 }}>iOS isn't letting OS run in the background. Turn on Background App Refresh for it in Settings.</Text>
          <Button label="Open Settings" variant="secondary" onPress={() => void Linking.openSettings()} />
        </>
      ) : null}
      <ErrorNote message={error} />
      <Button label={on ? 'Turn off' : 'Turn on'} variant="secondary" busy={busy} onPress={() => void set(!on)} />
    </View>
  );
}
