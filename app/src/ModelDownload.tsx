import { useEffect, useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import { gigabytes, LOCAL_MODEL } from './core/models';
import { deleteLocalModel, hasLocalModel, startDownload, subscribeDownload } from './llm';
import { Button, ErrorNote, F, useColors } from './ui';

/**
 * Downloads the model that writes briefs, or removes it. `onChanged` runs when it's ready or gone,
 * so the app can read its status again. `children` are its options, shown once it's on the phone.
 */
export function ModelDownload({ onChanged, children }: { onChanged(): void; children?: ReactNode }) {
  const c = useColors();
  const [state, setState] = useState<{ progress: number | null; error: string | null }>({ progress: null, error: null });
  const [ready, setReady] = useState(hasLocalModel);
  useEffect(() => subscribeDownload((next) => {
    setState(next);
    if (next.progress === null) {
      const now = hasLocalModel();
      setReady((was) => { if (was !== now) onChanged(); return now; });
    }
  }), [onChanged]);
  const remove = async () => {
    await deleteLocalModel().catch((e) => setState({ progress: null, error: e instanceof Error ? e.message : String(e) }));
    setReady(false);
    onChanged();
  };
  const help = { color: c.muted, fontFamily: F.sans, fontSize: 13, lineHeight: 19 } as const;
  const { progress } = state;
  return (
    <View style={{ gap: 12 }}>
      {progress !== null ? (
        <>
          <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontFamily: F.mono, fontSize: 13 }}>
            {`downloading ${(progress * 100).toFixed(1)}% · ${gigabytes(progress * LOCAL_MODEL.bytes)} of ${gigabytes(LOCAL_MODEL.bytes)}`}
          </Text>
          <View style={{ height: 4, borderRadius: 2, backgroundColor: c.line, overflow: 'hidden' }}>
            <View style={{ width: `${Math.round(progress * 100)}%`, height: 4, backgroundColor: c.accent }} />
          </View>
          <Text style={help}>Keep OS open until it finishes. Wi-Fi is best.</Text>
        </>
      ) : ready ? (
        <>
          <Text style={help}>{`${LOCAL_MODEL.name} is on this phone, takes ${gigabytes(LOCAL_MODEL.bytes)} and writes every brief here. Nothing you read or write is sent to an AI service, and it works offline.`}</Text>
          {children}
          <Button label={`Remove ${LOCAL_MODEL.name}`} variant="secondary" onPress={() => void remove()} />
        </>
      ) : (
        <>
          <Text style={help}>{`A one-time ${gigabytes(LOCAL_MODEL.bytes)} download of ${LOCAL_MODEL.id} from Ollama. It runs on this phone, so there's no account, key or cost.`}</Text>
          <Button label={`Download ${LOCAL_MODEL.name}, ${gigabytes(LOCAL_MODEL.bytes)}`} onPress={() => void startDownload()} />
        </>
      )}
      <ErrorNote message={state.error} />
    </View>
  );
}
