import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Platform, Pressable, Text, View } from 'react-native';
import { DEFAULT_VOICE_SETTINGS, type VoiceSettings } from './core/os';
import { PHONON_MAX_CHARS, phononVoiceName, speechText } from './core/voice';
import { hasPhonon, phononAvailable, speakWithPhonon, type Playback } from './speech';
import { F, R, useColors } from './ui';

const VoiceContext = createContext<VoiceSettings>(DEFAULT_VOICE_SETTINGS);
export const useVoice = () => useContext(VoiceContext);

export function VoiceProvider({ value, children }: { value: VoiceSettings | undefined; children: ReactNode }) {
  return <VoiceContext.Provider value={value ?? DEFAULT_VOICE_SETTINGS}>{children}</VoiceContext.Provider>;
}

/** Phonon needs the native module, which only the iOS build has. */
export const voiceAvailable = Platform.OS === 'ios';

type ListenState = 'idle' | 'loading' | 'playing';

/** Reads a brief aloud with Phonon, on this phone, in the voice chosen in Settings. */
export function ListenButton({ markdown }: { markdown: string }) {
  const c = useColors();
  const voice = useVoice();
  const [state, setState] = useState<ListenState>('idle');
  const [note, setNote] = useState<string | null>(null);
  const playback = useRef<Playback | null>(null);
  const cancelled = useRef(false);
  useEffect(() => () => playback.current?.stop(), []);

  const done = () => { playback.current = null; setState('idle'); };
  const listen = async () => {
    setNote(null);
    cancelled.current = false;
    if (!phononAvailable) return setNote('Reading aloud needs iOS 18 or later.');
    if (!hasPhonon()) return setNote('Download the Phonon voice in Settings, under Voice, to hear your briefs.');
    setState('loading');
    let finished = false;
    try {
      const reading = await speakWithPhonon(speechText(markdown, PHONON_MAX_CHARS), voice.phononVoice, (error) => {
        finished = true;
        if (error) setNote(`Phonon stopped partway: ${error}`);
        done();
      });
      if (cancelled.current) return reading.stop();
      if (finished) return;
      playback.current = reading;
      setState('playing');
    } catch (e) {
      if (cancelled.current) return;
      setNote(`Phonon couldn't read it: ${e instanceof Error ? e.message : 'it failed'}.`);
      done();
    }
  };
  const stop = () => {
    cancelled.current = true;
    playback.current?.stop();
    done();
  };

  if (!voiceAvailable) return null;
  const busy = state === 'loading';
  const by = voice.phononVoice === 'default' ? 'Phonon' : `Phonon · ${phononVoiceName(voice.phononVoice)}`;
  return (
    <View style={{ gap: 6 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={state === 'idle' ? 'Listen to this brief' : 'Stop reading'}
        onPress={state === 'idle' ? () => void listen() : stop}
        hitSlop={6}
        style={{ alignSelf: 'flex-start', minHeight: 40, paddingHorizontal: 14, borderRadius: R.pill, borderWidth: 1, borderColor: state === 'playing' ? c.accent : c.line2, flexDirection: 'row', alignItems: 'center', gap: 8 }}
      >
        {busy ? <ActivityIndicator size="small" color={c.text} /> : null}
        <Text style={{ color: c.text, fontFamily: F.sansMedium, fontSize: 14, textTransform: 'lowercase' }}>
          {state === 'idle' ? 'Listen' : busy ? 'Getting the voice · tap to cancel' : 'Stop'}
        </Text>
      </Pressable>
      {state === 'playing' ? <Text style={{ color: c.muted, fontFamily: F.mono, fontSize: 12 }}>{`read by ${by}`}</Text> : null}
      {note ? <Text accessibilityLiveRegion="polite" style={{ color: c.muted, fontFamily: F.sans, fontSize: 13, lineHeight: 18 }}>{note}</Text> : null}
    </View>
  );
}
