import { useEffect, useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { composioState, modelState, routerHealth, type RouterHealth, type RouterStatus } from '../settingsSummary';
import { COMPOSIO_URL, type Api, type Status } from '../api';
import { ToolList } from '../ToolList';
import { FREE_ROUTER, PRESET_MODEL, PRESET_MODELS, PRESET_PROVIDER } from '../core/models';
import { DEFAULT_ENERGY_PEAK, ENERGY_PEAK_LABEL, ENERGY_PEAK_PROFILE, ENERGY_PEAKS, type EnergyPeak } from '../core/compose';
import { Button, Card, Chip, ErrorNote, Field, message, Screen, Section, Title, useColors, F } from '../ui';
import { DEFAULT_VOICE_SETTINGS, type VoiceSettings } from '../core/os';
import {
  megabytes, PHONON_MODEL, PHONON_VOICES, TTS_MODELS, ttsModelName, VOICE_LANGUAGES, voiceLanguageName, WHISPER_MODEL_IDS, WHISPER_MODELS,
  type WhisperModel,
} from '../core/voice';
import { deleteModel, deletePhonon, downloadModel, downloadPhonon, hasModel, hasPhonon, phononAvailable } from '../speech';
import { voiceAvailable } from '../VoiceControls';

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
      await Promise.all([...WHISPER_MODEL_IDS.map((m) => deleteModel(m).catch(() => undefined)), deletePhonon().catch(() => undefined)]);
      setConfirm(false);
      onErased();
    } catch (e) {
      setError(message(e));
    }
  };
  return (
    <View style={{ gap: 10 }}>
      <Text style={{ color: c.text, fontFamily: F.sans, fontSize: 15, lineHeight: 22 }}>
        OS runs on this phone. Your keys are in its Keychain, and your goals, updates and briefs are in its own storage. It sends requests only to Composio, to read your tools, and to OpenRouter, to write the brief and, if you ask, read it aloud. Your voice is turned into text on this phone, and speech models download from Hugging Face.
      </Text>
      <ErrorNote message={error} />
      {confirm ? (
        <>
          <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontFamily: F.sans, fontSize: 15, lineHeight: 21 }}>Erase your keys, goals, updates, briefs, schedules and speech models from this phone? This can't be undone. Your Composio connections stay in your Composio account.</Text>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}><Button label="Erase" variant="danger" onPress={() => void erase()} /></View>
            <View style={{ flex: 1 }}><Button label="Cancel" variant="secondary" onPress={() => setConfirm(false)} /></View>
          </View>
        </>
      ) : <Button label="Erase everything on this phone" variant="danger" onPress={() => setConfirm(true)} />}
    </View>
  );
}

/** A label on the left and its value on the right, in the router and status cards. */
function InfoRow({ label, value, first, mono }: { label: string; value: string; first?: boolean; mono?: boolean }) {
  const c = useColors();
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} style={{ flexDirection: 'row', gap: 12, paddingHorizontal: 12, paddingVertical: 10, borderTopWidth: first ? 0 : 1, borderColor: c.line }}>
      <Text style={{ width: 64, color: c.muted, fontFamily: F.sans, fontSize: 13, lineHeight: 18 }}>{label}</Text>
      <Text style={{ flex: 1, color: c.text, fontFamily: mono ? F.mono : F.sans, fontSize: 13, lineHeight: 18 }}>{value}</Text>
    </View>
  );
}

/** Ok is a filled green dot, a warning a red ring, down a filled red dot, unknown a grey one. */
function HealthDot({ level }: { level: RouterHealth['level'] }) {
  const c = useColors();
  const color = level === 'ok' ? c.ok : level === 'unknown' ? c.muted : c.danger;
  return <View style={{ width: 10, height: 10, borderRadius: 5, borderWidth: 2, borderColor: color, backgroundColor: level === 'warn' ? 'transparent' : color }} />;
}

const short = (id: string) => id.split('/').pop()!;

/**
 * Your OpenRouter key, the router every AI call goes through, and how it's doing: where the next
 * request goes, which model answered last, and the credit left.
 */
function ModelSection({ api, status, onChanged }: { api: Api; status: Status; onChanged(): void }) {
  const c = useColors();
  const [router, setRouter] = useState<RouterStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const check = () => {
    setChecking(true);
    api.aiStatus().then(setRouter, () => setRouter(null)).finally(() => setChecking(false));
  };
  useEffect(check, [api, status.openrouter, status.hasBriefs]);
  const health = router && status.openrouter ? routerHealth(router) : null;
  return (
    <View style={{ gap: 10 }}>
      <KeyRow
        name="OpenRouter key"
        label="OpenRouter API key"
        state={status.openrouter}
        hint={status.openrouterHint}
        getKeyUrl="https://openrouter.ai/keys"
        getKeyLabel="Get an OpenRouter key"
        onSave={(k) => api.saveOpenRouterKey(k).then(onChanged)}
        onRemove={() => api.removeCredential('openrouter').then(onChanged)}
      />
      <View style={{ borderWidth: 1, borderColor: c.line, borderRadius: 10, backgroundColor: c.card }}>
        <InfoRow first label="Router" value={PRESET_MODEL} mono />
        <InfoRow label="Models" value={PRESET_MODELS.map(short).join(' → ')} mono />
        <InfoRow label="Rules" value={`cheapest provider · no prompt logging · max $${PRESET_PROVIDER.max_price.prompt.toFixed(2)} in / $${PRESET_PROVIDER.max_price.completion.toFixed(2)} out per M`} />
        <InfoRow label="Fallback" value={`${FREE_ROUTER} · no prompt logging`} mono />
      </View>
      {status.openrouter ? (
        <View style={{ borderWidth: 1, borderColor: c.line, borderRadius: 10, backgroundColor: c.card }}>
          <View accessible accessibilityRole="summary" accessibilityLabel={`Status: ${health?.label ?? 'checking'}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 10 }}>
            <HealthDot level={health?.level ?? 'unknown'} />
            <Text style={{ flex: 1, color: c.text, fontFamily: F.sansMedium, fontSize: 15 }}>{health?.label ?? (checking ? 'Checking…' : "Couldn't check")}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Check the router again" disabled={checking} onPress={check} hitSlop={12}>
              <Text style={{ color: checking ? c.muted : c.accent, fontFamily: F.sans, fontSize: 13 }}>{checking ? 'checking' : 'check'}</Text>
            </Pressable>
          </View>
          {health ? (
            <>
              <InfoRow label="Next" value={health.next} />
              <InfoRow label="Last" value={health.last} />
              <InfoRow label="Credit" value={health.credit} mono />
            </>
          ) : null}
        </View>
      ) : null}
    </View>
  );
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

/**
 * The language you speak, the Whisper model that hears it on this phone, and who reads briefs
 * aloud. Each choice is saved as soon as it's picked.
 */
function VoiceSection({ api, saved, onChanged }: { api: Api; saved: VoiceSettings; onChanged(): void }) {
  const c = useColors();
  const [voice, setVoice] = useState(saved);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<Partial<Record<WhisperModel, number>>>({});
  const [, setTick] = useState(0);
  useEffect(() => setVoice(saved), [saved]);
  const save = (change: Partial<VoiceSettings>) => {
    const before = voice;
    setVoice({ ...voice, ...change });
    setError(null);
    api.saveVoice(change).then(onChanged, (e) => { setVoice(before); setError(message(e)); });
  };
  const download = async (model: WhisperModel) => {
    setError(null);
    setProgress((p) => ({ ...p, [model]: 0 }));
    try {
      await downloadModel(model, (f) => setProgress((p) => ({ ...p, [model]: f })));
    } catch (e) {
      setError(message(e));
    } finally {
      setProgress((p) => { const next = { ...p }; delete next[model]; return next; });
    }
  };
  const remove = async (model: WhisperModel) => {
    await deleteModel(model).catch((e) => setError(message(e)));
    setTick((t) => t + 1);
  };
  // Phonon: a fraction while downloading, 'installing' while it's checked and compiled.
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
    }
  };
  const removePhonon = async () => {
    await deletePhonon().catch((e) => setError(message(e)));
    setTick((t) => t + 1);
  };
  const phononReady = hasPhonon();
  const model = voice.whisperModel;
  const ready = hasModel(model);
  const downloading = progress[model];
  const label = { fontFamily: F.sansMedium, fontSize: 14, color: c.text } as const;
  const help = { color: c.muted, fontFamily: F.sans, fontSize: 13, lineHeight: 19 } as const;
  return (
    <View style={{ gap: 14 }}>
      <Text style={{ color: c.ink2, fontFamily: F.text, fontSize: 15, lineHeight: 22 }}>
        Dictate updates and plans with the mic button. Whisper turns your words into text on this phone, so your voice never leaves it.
      </Text>

      <View style={{ gap: 8 }}>
        <Text style={label}>Language you speak</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {VOICE_LANGUAGES.map(([code, name]) => <Chip key={code} label={name} selected={voice.language === code} onPress={() => save({ language: code })} />)}
        </View>
        <Text style={help}>{voice.language === 'auto' ? 'Whisper works out the language from what you say. Picking yours makes it quicker and more accurate.' : `Whisper listens for ${voiceLanguageName(voice.language)}, and the phone's voice reads in it too.`}</Text>
      </View>

      <View style={{ gap: 8 }}>
        <Text style={label}>Speech model</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {WHISPER_MODEL_IDS.map((m) => (
            <Chip key={m} label={`${WHISPER_MODELS[m].label} · ${megabytes(WHISPER_MODELS[m].bytes)}`} selected={model === m} onPress={() => save({ whisperModel: m })} />
          ))}
        </View>
        <Text style={help}>{WHISPER_MODELS[model].note}</Text>
        {!voiceAvailable ? <Text style={help}>Dictation works in the iPhone and Android app.</Text>
          : downloading !== undefined ? (
            <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontFamily: F.mono, fontSize: 13 }}>{`downloading ${Math.round(downloading * 100)}%`}</Text>
          ) : ready ? (
            <Button label={`Remove ${WHISPER_MODELS[model].label} model`} variant="secondary" onPress={() => void remove(model)} />
          ) : (
            <Button label={`Download ${WHISPER_MODELS[model].label} model, ${megabytes(WHISPER_MODELS[model].bytes)}`} onPress={() => void download(model)} />
          )}
        {ready ? <Text style={help}>On this phone and ready. Works offline.</Text> : <Text style={help}>A one-time download from Hugging Face. Wi-Fi is best.</Text>}
      </View>

      <View style={{ gap: 8 }}>
        <Text style={label}>Reading briefs aloud</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Chip label="Phonon" selected={voice.speechVoice === 'phonon'} onPress={() => save({ speechVoice: 'phonon' })} />
          <Chip label="Free AI voice" selected={voice.speechVoice === 'openrouter'} onPress={() => save({ speechVoice: 'openrouter' })} />
          <Chip label="This phone's voice" selected={voice.speechVoice === 'device'} onPress={() => save({ speechVoice: 'device' })} />
        </View>
        <Text style={help}>
          {voice.speechVoice === 'phonon'
            ? "Gradium's Phonon reads on this phone, faster than it speaks, and sends nothing. English only: for other languages this phone's voice reads."
            : voice.speechVoice === 'openrouter'
              ? `${TTS_MODELS.map(ttsModelName).join(', then ')}, free through OpenRouter. The brief's text goes to Fish Audio, only where it isn't kept. If neither answers, this phone reads it.`
              : 'Works offline and sends nothing. Sounds more robotic.'}
        </Text>
      </View>

      {voice.speechVoice === 'phonon' ? (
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
            ) : phononReady ? (
              <Button label="Remove Phonon" variant="secondary" onPress={() => void removePhonon()} />
            ) : (
              <Button label={`Download Phonon, ${megabytes(PHONON_MODEL.bytes)}`} onPress={() => void getPhonon()} />
            )}
          {phononAvailable ? (
            <Text style={help}>
              {phononReady ? 'On this phone and ready. Works offline.' : 'A one-time download from Gradium on GitHub. Wi-Fi is best.'}
            </Text>
          ) : null}
        </View>
      ) : null}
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
      <Section title="Voice" collapsed summary={`${voiceLanguageName((status.voice ?? DEFAULT_VOICE_SETTINGS).language)} · ${WHISPER_MODELS[(status.voice ?? DEFAULT_VOICE_SETTINGS).whisperModel].label}`}>
        <VoiceSection api={api} saved={status.voice ?? DEFAULT_VOICE_SETTINGS} onChanged={onChanged} />
      </Section>
      <Section title="Tools" collapsed={tools > 0} summary={tools ? `${tools} ${tools === 1 ? 'tool' : 'tools'} selected` : 'None selected'}>
        <ToolList api={api} />
      </Section>
      <Section title="Keys" collapsed={keys.configured} summary={keys.summary}>
        <KeyRow name="Composio" label="Composio API key" state={status.composio} hint={status.composioHint} getKeyUrl={COMPOSIO_URL} onSave={(k) => api.saveComposioKey(k).then(onChanged)} onRemove={() => api.removeCredential('composio').then(onChanged)} />
      </Section>
      <Section title="Model" collapsed={model.configured} summary={model.summary}>
        <ModelSection api={api} status={status} onChanged={onChanged} />
      </Section>
      <Section title="Your data">
        <DataSection api={api} onErased={onChanged} />
      </Section>
    </Screen>
  );
}
