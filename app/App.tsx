import { InstrumentSerif_400Regular } from '@expo-google-fonts/instrument-serif';
import { Geist_400Regular, Geist_500Medium, Geist_600SemiBold } from '@expo-google-fonts/geist';
import { GeistMono_400Regular, GeistMono_500Medium } from '@expo-google-fonts/geist-mono';
import { useFonts } from 'expo-font';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, Linking, Platform, Pressable, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Notifications from 'expo-notifications';
import * as Sharing from 'expo-sharing';
import { OSInbox } from './modules/inbox';
import type { Api, Status } from './src/api';
import { deliveredIn, openOs } from './src/device';
import { backgroundSupported, scheduleBackground } from './src/background';
import { GOALS_URL } from './src/glance';
import { sharedText } from './src/incoming';
import { RefreshContext, type RefreshState } from './src/refresh';
import { ComposioScreen, FirstBriefScreen, isOnboarded, ToolsScreen } from './src/screens/Onboarding';
import { GoalsScreen } from './src/screens/Goals';
import { SchedulesScreen } from './src/screens/Schedules';
import { SettingsScreen } from './src/screens/Settings';
import { kindForHour, TodayScreen } from './src/screens/Today';
import { UpdateModal } from './src/UpdateModal';
import { ErrorNote, F, Loading, message, R, Screen, ThemeProvider, Title, useColors } from './src/ui';
import { VoiceProvider } from './src/VoiceControls';

type Tab = 'today' | 'goals' | 'schedule' | 'settings';
const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: 'goals', label: 'Goals' },
  { id: 'schedule', label: 'Schedule' },
  { id: 'settings', label: 'Settings' },
];

function TabBar({ tab, onChange }: { tab: Tab; onChange(tab: Tab): void }) {
  const c = useColors();
  const { bottom } = useSafeAreaInsets();
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: 'row', borderTopWidth: 1, borderColor: c.line, backgroundColor: c.card, paddingBottom: bottom }}>
      {TABS.map((t) => (
        <Pressable key={t.id} accessibilityRole="tab" accessibilityState={{ selected: tab === t.id }} onPress={() => onChange(t.id)} style={{ flex: 1, minHeight: 52, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: tab === t.id ? c.accent : c.muted, fontFamily: tab === t.id ? F.sansBold : F.sansMedium, fontSize: 14 }}>{t.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function Header({ onUpdate }: { onUpdate(): void }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 8, backgroundColor: c.bg }}>
      <Text accessibilityRole="header" style={{ color: c.text, fontFamily: F.display, fontSize: 30, lineHeight: 32, letterSpacing: -0.4 }}>os</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Add an update"
        onPress={onUpdate}
        style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: 20, borderRadius: R.pill, backgroundColor: c.accent, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.8 : 1 })}
      >
        <Text style={{ color: c.onAccent, fontFamily: F.sansMedium, fontSize: 15 }}>update</Text>
      </Pressable>
    </View>
  );
}

/** Says which brief is being written, so the Today screen's wait makes sense. */
function WritingBanner({ writing }: { writing: string | null }) {
  const c = useColors();
  if (!writing) return null;
  return (
    <View accessibilityLiveRegion="polite" style={{ paddingHorizontal: 20, paddingVertical: 8, backgroundColor: c.deep, borderBottomWidth: 1, borderColor: c.line }}>
      <Text style={{ color: c.text, fontFamily: F.sans, fontSize: 13, lineHeight: 18 }}>{`Writing ${writing}…`}</Text>
    </View>
  );
}

function Root() {
  const c = useColors();
  const [api, setApi] = useState<Api | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toolsDone, setToolsDone] = useState(false);
  const [tab, setTab] = useState<Tab>('today');
  const [updating, setUpdating] = useState(false);
  const [refresh, setRefresh] = useState<RefreshState>({ refreshKey: 0, writing: null });
  const [draft, setDraft] = useState<string | null>(null);
  const clearDraft = useCallback(() => setDraft(null), []);

  useEffect(() => {
    openOs().then(setApi, (e) => setError(message(e)));
  }, []);

  const reload = useCallback(async () => {
    if (!api) return;
    try {
      setStatus(await api.status());
      setError(null);
    } catch (e) {
      setError(message(e));
    }
  }, [api]);
  useEffect(() => {
    void reload();
  }, [reload, refresh.refreshKey]);

  /** Writes a scheduled brief whose time has passed, when the app opens, comes back, or a reminder is tapped. */
  const running = useRef(false);
  /** Asked for again while one was being written, such as by Siri. */
  const again = useRef(false);
  const runDue = useCallback(async () => {
    if (!api) return;
    if (running.current) {
      again.current = true;
      return;
    }
    running.current = true;
    try {
      // What Siri and Shortcuts left comes first, so the brief below reads it.
      const waiting = OSInbox?.take();
      for (const { text, at } of waiting?.updates ?? []) await api.addUpdate(text, at).catch(() => undefined);
      const due = api.hasDueSchedule();
      if (!due && !waiting?.brief) return;
      if (waiting?.brief) setTab('today');
      setRefresh((r) => ({ ...r, writing: due ? 'your scheduled brief' : 'your brief' }));
      // A schedule that's due is the brief that was asked for, so only one is written.
      const brief = await (due ? api.runDueSchedule() : api.generateBrief(kindForHour(new Date().getHours()))).catch((e) => {
        if (waiting?.brief) Alert.alert("Your brief wasn't written", message(e));
        return null;
      });
      setRefresh((r) => ({ refreshKey: r.refreshKey + (brief ? 1 : 0), writing: null }));
    } finally {
      running.current = false;
      if (again.current) {
        again.current = false;
        void runDue();
      }
    }
  }, [api]);
  useEffect(() => {
    if (!api || !status || !isOnboarded(status)) return;
    void runDue();
    void api.syncApple();
    if (backgroundSupported) void scheduleBackground(Boolean(status.backgroundRefresh)).catch(() => undefined);
    /** Opens the update box with what another app shared, to look over and save. */
    const takeShared = () => {
      if (Platform.OS !== 'ios') return;
      try {
        const text = sharedText(Sharing.getSharedPayloads());
        Sharing.clearSharedPayloads();
        if (!text) return;
        setDraft(text);
        setUpdating(true);
      } catch {
        // Nothing to take, or a build without the share extension.
      }
    };
    takeShared();
    const asked = OSInbox?.addListener('onChange', () => void runDue());
    const appState = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return;
      takeShared();
      void runDue();
      // Goal reminders are one-off dates, so they're set again for the days ahead.
      api.syncGoalReminders();
      void api.syncApple();
    });
    /** Marks the goal delivered when that's the button that was tapped. */
    const deliver = (response: Notifications.NotificationResponse | null): boolean => {
      const id = response && deliveredIn(response);
      if (!id) return false;
      // Forgotten first, so a goal opened again later isn't delivered by the same tap.
      Notifications.clearLastNotificationResponse();
      setTab('goals');
      api.setDelivered(id, true).then(
        () => setRefresh((r) => ({ ...r, refreshKey: r.refreshKey + 1 })),
        // Deleted since the reminder was set.
        () => undefined,
      );
      return true;
    };
    // The tap that started the app came before anything was listening.
    deliver(Notifications.getLastNotificationResponse());
    const tapped = Notifications.addNotificationResponseReceivedListener((response) => {
      if (deliver(response)) return;
      if (response.notification.request.content.data?.goals === true) setTab('goals');
      else void runDue();
    });
    /** A tap on the Live Activity opens Goals. */
    const openLink = (url: string | null | undefined) => { if (url === GOALS_URL) setTab('goals'); };
    void Linking.getInitialURL().then(openLink, () => undefined);
    const linked = Linking.addEventListener('url', ({ url }) => openLink(url));
    return () => {
      linked.remove();
      asked?.remove();
      appState.remove();
      tapped.remove();
    };
    // Starts once onboarding is done; status changes after that don't restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, runDue, status && isOnboarded(status)]);

  const body = () => {
    if (!api || !status) {
      return error ? (
        <Screen>
          <Title>OS couldn't start</Title>
          <ErrorNote message={error} />
        </Screen>
      ) : <Loading label="Starting…" />;
    }
    if (!isOnboarded(status)) {
      if (!status.composio) return <ComposioScreen api={api} onDone={() => void reload()} />;
      if (!status.selectedToolkits.length || !toolsDone) return <ToolsScreen api={api} onDone={() => { setToolsDone(true); void reload(); }} />;
      return <FirstBriefScreen api={api} status={status} onDone={() => { setTab('today'); void reload(); }} />;
    }
    return (
      <VoiceProvider value={status.voice}>
        <Header onUpdate={() => setUpdating(true)} />
        <WritingBanner writing={refresh.writing} />
        <UpdateModal api={api} visible={updating} draft={draft} onDraftUsed={clearDraft} onClose={() => setUpdating(false)} />
        <View style={{ flex: 1 }}>
          {tab === 'today' ? <TodayScreen api={api} selected={status.selectedToolkits} hasSchedules={status.hasSchedules} onSchedule={() => setTab('schedule')} /> : null}
          {tab === 'goals' ? <GoalsScreen api={api} /> : null}
          {tab === 'schedule' ? <SchedulesScreen api={api} onChanged={() => void reload()} /> : null}
          {tab === 'settings' ? <SettingsScreen api={api} status={status} onChanged={() => void reload()} /> : null}
        </View>
        <TabBar tab={tab} onChange={setTab} />
      </VoiceProvider>
    );
  };

  return (
    <RefreshContext.Provider value={refresh}>
      <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: c.bg }}>
        {body()}
      </SafeAreaView>
    </RefreshContext.Provider>
  );
}

export default function App() {
  // Falls back to system fonts if loading fails, rather than leaving a blank screen.
  const [fontsLoaded, fontError] = useFonts({
    InstrumentSerif_400Regular,
    Geist_400Regular,
    Geist_500Medium,
    Geist_600SemiBold,
    GeistMono_400Regular,
    GeistMono_500Medium,
  });
  if (!fontsLoaded && !fontError) return null;

  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <StatusBar style="auto" />
        <Root />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
