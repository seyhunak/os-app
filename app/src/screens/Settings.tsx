import { useEffect, useState } from 'react';
import { Alert, Linking, Switch, Text, View } from 'react-native';
import { composioState, modelState } from '../settingsSummary';
import { COMPOSIO_URL, type Api, type Status } from '../api';
import { ToolList } from '../ToolList';
import { LOCAL_MODEL, megabytes } from '../core/models';
import { Button, Card, Chip, ErrorNote, Field, message, Screen, Section, Title, useColors, F } from '../ui';
import { DEFAULT_VOICE_SETTINGS, type VoiceSettings } from '../core/os';
import { PHONON_MODEL, PHONON_VOICES, phononVoiceName } from '../core/voice';
import { deletePhonon, downloadPhonon, hasPhonon, phononAvailable } from '../speech';
import { deleteLocalModel } from '../llm';
import { backgroundSupported, scheduleBackground } from '../background';
import { BackgroundSection } from '../BackgroundSection';
import { lockKey } from '../device';
import { OSInbox } from '../../modules/inbox';
import { ModelDownload } from '../ModelDownload';

const DOTS = '••••••••••••';

function KeyRow({ name, label, state, hint, getKeyUrl, getKeyLabel, optional, onSave, onRemove }: {
  name: string; label: string; state: Status['composio']; hint: string | null; getKeyUrl?: string; getKeyLabel?: string; optional?: boolean;
  onSave(key: string): Promise<unknown>; onRemove(): Promise<unknown>;
}) {
  const c = useColors();
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      setValue('');
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <Text style={{ color: c.text, fontSize: 16, fontFamily: F.sansMedium }}>{name}</Text>
      <>
          <Field
            label={label}
            value={value}
            onChangeText={setValue}
            secureTextEntry
            placeholder={hint ? `${DOTS}${hint}` : 'Paste your key'}
            {...(hint ? { placeholderTextColor: c.text } : {})}
            hint={state ? 'Saved in this phone’s Keychain. Paste a new key to replace it.' : 'Kept in this phone’s Keychain.'}
          />
          <ErrorNote message={error} />
          {!state && getKeyUrl ? <Button label={getKeyLabel ?? `Open ${name}`} {...(optional ? { variant: 'secondary' as const } : {})} onPress={() => void Linking.openURL(getKeyUrl)} /> : null}
          {value.trim() ? <Button label={state ? 'Replace key' : 'Save key'} variant="secondary" busy={busy} disabled={value.trim().length < 8} onPress={() => void run(() => onSave(value.trim()))} /> : null}
          {state ? <Button label="Remove key" variant="danger" disabled={busy} onPress={() => void run(onRemove)} /> : null}
      </>
    </Card>
  );
}

/** What stays on this phone, and a way to erase it. */
function DataSection({ api, onErased }: { api: Api; onErased(): void }) {
  const c = useColors();
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const erase = async () => {
    try {
      const { leftInApple } = await api.eraseEverything();
      // Anything Siri left that OS hasn't taken yet, and the background reads.
      OSInbox?.take();
      lockKey(false);
      await scheduleBackground(false).catch(() => undefined);
      await Promise.all([deleteLocalModel().catch(() => undefined), deletePhonon().catch(() => undefined)]);
      setConfirm(false);
      // An alert, since this screen goes as soon as there's no key.
      if (leftInApple) Alert.alert('Some of it is still in Apple\'s apps', "Everything on this phone is erased, but OS couldn't remove what it added to Apple Calendar and Reminders. Delete the OS calendar and list there.");
      onErased();
    } catch (e) {
      setError(message(e));
    }
  };
  return (
    <View style={{ gap: 10 }}>
      <Text style={{ color: c.text, fontFamily: F.sans, fontSize: 15, lineHeight: 22 }}>
        OS runs on this phone. Your Composio key is in its Keychain, and your goals, updates and briefs are in its own storage. It sends requests only to Composio, to read your tools. What it reads from Apple Calendar and Reminders is never sent anywhere. If you keep goals in them, what OS adds goes where those apps keep their data, such as iCloud. Briefs are written and read aloud on this phone, by models downloaded once from Ollama and GitHub.
      </Text>
      <ErrorNote message={error} />
      {confirm ? (
        <>
          <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontFamily: F.sans, fontSize: 15, lineHeight: 21 }}>Erase your key, goals, updates, briefs, schedules and downloaded models from this phone, and what OS added to Apple Calendar and Reminders? This can't be undone. Your Composio connections stay in your Composio account.</Text>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}><Button label="Erase" variant="danger" onPress={() => void erase()} /></View>
            <View style={{ flex: 1 }}><Button label="Cancel" variant="secondary" onPress={() => setConfirm(false)} /></View>
          </View>
        </>
      ) : <Button label="Erase everything on this phone" variant="danger" onPress={() => setConfirm(true)} />}
    </View>
  );
}

/** Whether the model thinks before it writes, with what that costs and gives. Saved as soon as it's switched. */
function ThinkingSwitch({ api, saved, onChanged }: { api: Api; saved: boolean; onChanged(): void }) {
  const c = useColors();
  const [on, setOn] = useState(saved);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setOn(saved), [saved]);
  const save = (next: boolean) => {
    setOn(next);
    setError(null);
    api.setThinking(next).then(onChanged, (e) => { setOn(!next); setError(message(e)); });
  };
  const help = { color: c.muted, fontFamily: F.sans, fontSize: 13, lineHeight: 19 } as const;
  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <Text style={{ flex: 1, color: c.text, fontFamily: F.sansMedium, fontSize: 16, lineHeight: 22 }}>Think before writing</Text>
        <Switch accessibilityLabel="Think before writing" value={on} onValueChange={save} trackColor={{ true: c.accent, false: c.line2 }} />
      </View>
      <Text style={{ color: c.ink2, fontFamily: F.text, fontSize: 15, lineHeight: 22 }}>
        {on
          ? `${LOCAL_MODEL.name} goes through your items one by one before it writes. Briefs take longer, and it's often better at telling signal from noise.`
          : `${LOCAL_MODEL.name} writes the brief straight away. Briefs are ready sooner, and more noise can end up among your signals.`}
      </Text>
      <Text style={help}>Changes apply from your next brief. The thinking happens on this phone, has a limit, and is never shown or saved. There's nothing extra to download.</Text>
      <ErrorNote message={error} />
    </Card>
  );
}

/** The model that writes briefs, on this phone, and how it works. */
function ModelSection({ api, thinking, onChanged }: { api: Api; thinking: boolean; onChanged(): void }) {
  return (
    <ModelDownload onChanged={onChanged}>
      <ThinkingSwitch api={api} saved={thinking} onChanged={onChanged} />
    </ModelDownload>
  );
}

/** Which Phonon voice reads briefs aloud, and Phonon's download. Saved as soon as it's picked. */
function VoiceSection({ api, saved, onChanged }: { api: Api; saved: VoiceSettings; onChanged(): void }) {
  const c = useColors();
  const [voice, setVoice] = useState(saved);
  const [error, setError] = useState<string | null>(null);
  const [, setTick] = useState(0);
  useEffect(() => setVoice(saved), [saved]);
  const save = (change: Partial<VoiceSettings>) => {
    const before = voice;
    setVoice({ ...voice, ...change });
    setError(null);
    api.saveVoice(change).then(onChanged, (e) => { setVoice(before); setError(message(e)); });
  };
  // A fraction while downloading, 'installing' while it's checked and compiled.
  const [phonon, setPhonon] = useState<number | 'installing' | null>(null);
  const getPhonon = async () => {
    setError(null);
    setPhonon(0);
    try {
      await downloadPhonon((f) => setPhonon(f >= 1 ? 'installing' : f));
    } catch (e) {
      setError(message(e));
    } finally {
      setPhonon(null);
      onChanged();
    }
  };
  const removePhonon = async () => {
    await deletePhonon().catch((e) => setError(message(e)));
    setTick((t) => t + 1);
    onChanged();
  };
  const ready = hasPhonon();
  const label = { fontFamily: F.sansMedium, fontSize: 14, color: c.text } as const;
  const help = { color: c.muted, fontFamily: F.sans, fontSize: 13, lineHeight: 19 } as const;
  return (
    <View style={{ gap: 14 }}>
      <Text style={{ color: c.ink2, fontFamily: F.text, fontSize: 15, lineHeight: 22 }}>
        Gradium's Phonon reads your briefs aloud on this phone, faster than it speaks, and sends nothing. English only.
      </Text>
      <View style={{ gap: 8 }}>
        <Text style={label}>Phonon voice</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {PHONON_VOICES.map(([id, name, accent]) => (
            <Chip key={id} label={`${name} · ${accent}`} selected={voice.phononVoice === id} onPress={() => save({ phononVoice: id })} />
          ))}
        </View>
        {!phononAvailable ? <Text style={help}>Phonon works in the iPhone app, on iOS 18 or later.</Text>
          : phonon === 'installing' ? (
            <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontFamily: F.mono, fontSize: 13 }}>checking and preparing the voice</Text>
          ) : phonon !== null ? (
            <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontFamily: F.mono, fontSize: 13 }}>{`downloading ${Math.round(phonon * 100)}%`}</Text>
          ) : ready ? (
            <Button label="Remove Phonon" variant="secondary" onPress={() => void removePhonon()} />
          ) : (
            <Button label={`Download Phonon, ${megabytes(PHONON_MODEL.bytes)}`} onPress={() => void getPhonon()} />
          )}
        {phononAvailable ? <Text style={help}>{ready ? 'On this phone and ready. Works offline.' : 'A one-time download from Gradium on GitHub. Wi-Fi is best.'}</Text> : null}
      </View>
      <ErrorNote message={error} />
    </View>
  );
}

export function SettingsScreen({ api, status, onChanged }: { api: Api; status: Status; onChanged(): void }) {
  // Set-up sections start collapsed to keep the page quiet. Anything missing starts open.
  const keys = composioState(status);
  const model = modelState(status);
  const tools = status.selectedToolkits.length;
  return (
    <Screen>
      <Title>Settings</Title>
      <Section title="Voice" collapsed summary={!hasPhonon() ? 'Phonon to download' : (status.voice ?? DEFAULT_VOICE_SETTINGS).phononVoice === 'default' ? 'Phonon' : `Phonon · ${phononVoiceName((status.voice ?? DEFAULT_VOICE_SETTINGS).phononVoice)}`}>
        <VoiceSection api={api} saved={status.voice ?? DEFAULT_VOICE_SETTINGS} onChanged={onChanged} />
      </Section>
      <Section title="Tools" collapsed={tools > 0} summary={tools ? `${tools} ${tools === 1 ? 'tool' : 'tools'} selected` : 'None selected'}>
        <ToolList api={api} onSaved={onChanged} />
      </Section>
      <Section title="Keys" collapsed={keys.configured} summary={keys.summary}>
        <KeyRow name="Composio" label="Composio API key" state={status.composio} hint={status.composioHint} getKeyUrl={COMPOSIO_URL} onSave={(k) => api.saveComposioKey(k).then(onChanged)} onRemove={() => api.removeCredential('composio').then(onChanged)} />
      </Section>
      <Section title="Model" collapsed={model.configured} summary={model.summary}>
        <ModelSection api={api} thinking={status.thinking} onChanged={onChanged} />
      </Section>
      {backgroundSupported ? (
        <Section title="Background" collapsed summary={status.backgroundRefresh ? 'On' : 'Off'}>
          <BackgroundSection api={api} on={Boolean(status.backgroundRefresh)} onChanged={onChanged} />
        </Section>
      ) : null}
      <Section title="Your data">
        <DataSection api={api} onErased={onChanged} />
      </Section>
    </Screen>
  );
}
