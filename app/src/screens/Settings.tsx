import { useEffect, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { composioState, modelState } from '../settingsSummary';
import { COMPOSIO_URL, type Api, type Status } from '../api';
import { ToolList } from '../ToolList';
import { DEFAULT_ENERGY_PEAK, ENERGY_PEAK_LABEL, ENERGY_PEAK_PROFILE, ENERGY_PEAKS, type EnergyPeak } from '../core/compose';
import { megabytes } from '../core/models';
import { Button, Card, Chip, ErrorNote, Field, message, Screen, Section, Title, useColors, F } from '../ui';
import { DEFAULT_VOICE_SETTINGS, type VoiceSettings } from '../core/os';
import { PHONON_MODEL, PHONON_VOICES, phononVoiceName } from '../core/voice';
import { deletePhonon, downloadPhonon, hasPhonon, phononAvailable } from '../speech';
import { deleteLocalModel } from '../llm';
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
      await api.eraseEverything();
      await Promise.all([deleteLocalModel().catch(() => undefined), deletePhonon().catch(() => undefined)]);
      setConfirm(false);
      onErased();
    } catch (e) {
      setError(message(e));
    }
  };
  return (
    <View style={{ gap: 10 }}>
      <Text style={{ color: c.text, fontFamily: F.sans, fontSize: 15, lineHeight: 22 }}>
        OS runs on this phone. Your Composio key is in its Keychain, and your goals, updates and briefs are in its own storage. It sends requests only to Composio, to read your tools. Apple Calendar and Reminders are read on the phone and never sent anywhere. Briefs are written and read aloud on this phone, by models downloaded once from Ollama and GitHub.
      </Text>
      <ErrorNote message={error} />
      {confirm ? (
        <>
          <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontFamily: F.sans, fontSize: 15, lineHeight: 21 }}>Erase your key, goals, updates, briefs, schedules and downloaded models from this phone? This can't be undone. Your Composio connections stay in your Composio account.</Text>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}><Button label="Erase" variant="danger" onPress={() => void erase()} /></View>
            <View style={{ flex: 1 }}><Button label="Cancel" variant="secondary" onPress={() => setConfirm(false)} /></View>
          </View>
        </>
      ) : <Button label="Erase everything on this phone" variant="danger" onPress={() => setConfirm(true)} />}
    </View>
  );
}

/** The model that writes briefs, on this phone. */
function ModelSection({ onChanged }: { onChanged(): void }) {
  return <ModelDownload onChanged={onChanged} />;
}

/** When energy peaks, so the day plan puts deep work in the sharpest hours. Saved as soon as it's picked. */
function EnergySection({ api, saved, onChanged }: { api: Api; saved: EnergyPeak; onChanged(): void }) {
  const c = useColors();
  const [peak, setPeak] = useState(saved);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setPeak(saved), [saved]);
  const pick = (next: EnergyPeak) => {
    if (next === peak) return;
    const before = peak;
    setPeak(next);
    setError(null);
    api.saveEnergyPeak(next).then(onChanged, (e) => { setPeak(before); setError(message(e)); });
  };
  return (
    <View style={{ gap: 10 }}>
      <Text style={{ color: c.ink2, fontFamily: F.text, fontSize: 15, lineHeight: 22 }}>When you're sharpest. The day plan puts deep work there and light work in your dip.</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {ENERGY_PEAKS.map((p) => <Chip key={p} label={ENERGY_PEAK_LABEL[p]} selected={p === peak} onPress={() => pick(p)} />)}
      </View>
      <Text style={{ color: c.muted, fontFamily: F.sans, fontSize: 14, lineHeight: 20 }}>{ENERGY_PEAK_PROFILE[peak]}</Text>
      <ErrorNote message={error} />
    </View>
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
      <Section title="Energy" collapsed summary={ENERGY_PEAK_LABEL[status.energyPeak ?? DEFAULT_ENERGY_PEAK]}>
        <EnergySection api={api} saved={status.energyPeak ?? DEFAULT_ENERGY_PEAK} onChanged={onChanged} />
      </Section>
      <Section title="Voice" collapsed summary={!hasPhonon() ? 'Phonon to download' : (status.voice ?? DEFAULT_VOICE_SETTINGS).phononVoice === 'default' ? 'Phonon' : `Phonon · ${phononVoiceName((status.voice ?? DEFAULT_VOICE_SETTINGS).phononVoice)}`}>
        <VoiceSection api={api} saved={status.voice ?? DEFAULT_VOICE_SETTINGS} onChanged={onChanged} />
      </Section>
      <Section title="Tools" collapsed={tools > 0} summary={tools ? `${tools} ${tools === 1 ? 'tool' : 'tools'} selected` : 'None selected'}>
        <ToolList api={api} />
      </Section>
      <Section title="Keys" collapsed={keys.configured} summary={keys.summary}>
        <KeyRow name="Composio" label="Composio API key" state={status.composio} hint={status.composioHint} getKeyUrl={COMPOSIO_URL} onSave={(k) => api.saveComposioKey(k).then(onChanged)} onRemove={() => api.removeCredential('composio').then(onChanged)} />
      </Section>
      <Section title="Model" collapsed={model.configured} summary={model.summary}>
        <ModelSection onChanged={onChanged} />
      </Section>
      <Section title="Your data">
        <DataSection api={api} onErased={onChanged} />
      </Section>
    </Screen>
  );
}
