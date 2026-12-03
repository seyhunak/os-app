import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Platform, Pressable, Text, View } from 'react-native';
import { requestRecordingPermissionsAsync, useAudioStream } from 'expo-audio';
import { DEFAULT_VOICE_SETTINGS, type VoiceSettings } from './core/os';
import {
  describeSpeechError, MAX_DICTATION_SECONDS, PHONON_MAX_CHARS, phononSpeaks, phononVoiceName, speechText, toWhisperPcm, ttsModelName,
  WHISPER_RATE,
} from './core/voice';
import { hasModel, hasPhonon, phononAvailable, playAudio, prepareAudio, speakOnDevice, speakWithPhonon, transcribe, type Playback } from './speech';
import type { Api } from './api';
import { F, R, useColors } from './ui';

const VoiceContext = createContext<VoiceSettings>(DEFAULT_VOICE_SETTINGS);
export const useVoice = () => useContext(VoiceContext);

export function VoiceProvider({ value, children }: { value: VoiceSettings | undefined; children: ReactNode }) {
  return <VoiceContext.Provider value={value ?? DEFAULT_VOICE_SETTINGS}>{children}</VoiceContext.Provider>;
}

/** Voice needs native modules, which the web build doesn't have. */
export const voiceAvailable = Platform.OS === 'ios' || Platform.OS === 'android';

type MicState = 'idle' | 'listening' | 'writing';

/**
 * Tap to talk, tap again to stop. Whisper turns it into text on this phone, in the language set in
 * Settings, and `onText` gets the words to add to the field.
 */
export function MicButton({ onText, label = 'Dictate' }: { onText(text: string): void; label?: string }) {
  const c = useColors();
  const voice = useVoice();
  const [state, setState] = useState<MicState>('idle');
  const [note, setNote] = useState<string | null>(null);
  const chunks = useRef<ArrayBuffer[]>([]);
  const format = useRef({ rate: WHISPER_RATE, channels: 1 });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { stream } = useAudioStream({
    sampleRate: WHISPER_RATE,
    channels: 1,
    encoding: 'int16',
    onBuffer: (b) => {
      chunks.current.push(b.data);
      format.current = { rate: b.sampleRate, channels: b.channels };
    },
  });
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
    try { stream.stop(); } catch { /* already stopped */ }
  }, [stream]);

  const stop = async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    try { stream.stop(); } catch { /* already stopped */ }
    setState('writing');
    try {
      const pcm = toWhisperPcm(chunks.current, format.current.rate, format.current.channels);
      chunks.current = [];
      if (pcm.byteLength < WHISPER_RATE) {
        setNote("That was too short to hear. Tap, speak, then tap again.");
        return;
      }
      const text = await transcribe(pcm, voice.whisperModel, voice.language);
      if (text) onText(text);
      else setNote("Didn't catch any words. Try again a little closer to the phone.");
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Couldn't turn that into text");
    } finally {
      setState('idle');
      void prepareAudio(false);
    }
  };

  const start = async () => {
    setNote(null);
    if (!hasModel(voice.whisperModel)) {
      setNote('Download a speech model in Settings, under Voice, to dictate.');
      return;
    }
    const permission = await requestRecordingPermissionsAsync();
    if (!permission.granted) {
      setNote('OS needs the microphone to hear you. You can allow it in your phone’s settings.');
      return;
    }
    chunks.current = [];
    await prepareAudio(true);
    try {
      await stream.start();
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Couldn't start the microphone");
      return;
    }
    setState('listening');
    timer.current = setTimeout(() => void stop(), MAX_DICTATION_SECONDS * 1000);
  };

  if (!voiceAvailable) return null;
  const listening = state === 'listening';
  const text = listening ? 'Listening · tap to stop' : state === 'writing' ? 'Writing it down' : label;
  return (
    <View style={{ gap: 6, alignItems: 'flex-start' }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={listening ? 'Stop dictating' : label}
        accessibilityState={{ busy: state === 'writing', disabled: state === 'writing' }}
        disabled={state === 'writing'}
        onPress={() => void (listening ? stop() : start())}
        hitSlop={6}
        style={{ minHeight: 40, paddingHorizontal: 14, borderRadius: R.pill, borderWidth: 1, flexDirection: 'row', alignItems: 'center', gap: 8, borderColor: listening ? c.accent : c.line2, backgroundColor: listening ? c.accentSoft : 'transparent' }}
      >
        {state === 'writing' ? <ActivityIndicator size="small" color={c.text} /> : <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: listening ? c.danger : c.muted }} />}
        <Text style={{ color: c.text, fontFamily: F.sansMedium, fontSize: 14, textTransform: 'lowercase' }}>{text}</Text>
      </Pressable>
      {note ? <Text accessibilityLiveRegion="polite" style={{ color: c.muted, fontFamily: F.sans, fontSize: 13, lineHeight: 18 }}>{note}</Text> : null}
    </View>
  );
}

type ListenState = 'idle' | 'loading' | 'playing';

/**
 * Reads a brief aloud with the voice chosen in Settings: Phonon on this phone, or the free
 * OpenRouter voice. When that can't read it, the phone's built-in voice does and a note says why.
 */
export function ListenButton({ api, markdown }: { api: Api; markdown: string }) {
  const c = useColors();
  const voice = useVoice();
  const [state, setState] = useState<ListenState>('idle');
  const [note, setNote] = useState<string | null>(null);
  const [by, setBy] = useState<string | null>(null);
  const playback = useRef<Playback | null>(null);
  const cancelled = useRef(false);
  useEffect(() => () => playback.current?.stop(), []);

  const done = () => { playback.current = null; setState('idle'); };
  const onDevice = () => {
    setBy('this phone');
    playback.current = speakOnDevice(speechText(markdown), voice.language, done);
    setState('playing');
  };
  const withPhonon = async () => {
    const why = !phononAvailable
      ? 'Phonon needs iOS 18 or later'
      : !phononSpeaks(voice.language)
        ? 'Phonon reads only English'
        : !hasPhonon()
          ? "the Phonon voice isn't downloaded yet"
          : null;
    if (why) {
      setNote(`Read by this phone, because ${why}.`);
      return onDevice();
    }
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
      setBy(voice.phononVoice === 'default' ? 'Phonon' : `Phonon · ${phononVoiceName(voice.phononVoice)}`);
      setState('playing');
    } catch (e) {
      if (cancelled.current) return;
      setNote(`Read by this phone, because ${e instanceof Error ? e.message : 'Phonon failed'}.`);
      onDevice();
    }
  };
  const listen = async () => {
    setNote(null);
    cancelled.current = false;
    if (voice.speechVoice === 'device') return onDevice();
    if (voice.speechVoice === 'phonon') return withPhonon();
    setState('loading');
    try {
      const speech = await api.speak(markdown);
      if (cancelled.current) return;
      setBy(ttsModelName(speech.model));
      playback.current = await playAudio(speech.audio, done);
      setState('playing');
    } catch (e) {
      if (cancelled.current) return;
      setNote(`Read by this phone, because ${describeSpeechError(e)}.`);
      onDevice();
    }
  };
  const stop = () => {
    cancelled.current = true;
    playback.current?.stop();
    done();
  };

  if (!voiceAvailable) return null;
  const busy = state === 'loading';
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
      {state === 'playing' && by ? <Text style={{ color: c.muted, fontFamily: F.mono, fontSize: 12 }}>{`read by ${by}`}</Text> : null}
      {note ? <Text accessibilityLiveRegion="polite" style={{ color: c.muted, fontFamily: F.sans, fontSize: 13, lineHeight: 18 }}>{note}</Text> : null}
    </View>
  );
}
