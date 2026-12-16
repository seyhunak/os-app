import { Gauge, HStack, Image, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import { activityBackgroundTint, containerBackground, font, foregroundStyle, frame, lineLimit, padding, privacySensitive } from '@expo/ui/swift-ui/modifiers';
import { createLiveActivity, createWidget, type WidgetEnvironment } from 'expo-widgets';
import type { Goal } from './core/goals';
import type { Glance } from './core/os';
import { deadlineFrame, widgetTimeline, type DeadlineFrame, type WidgetFrame } from './glance';

/**
 * The Today widget: the top signal, and the nearest promise. A function marked 'widget' is turned
 * into text and run by the widget itself, so everything it uses has to be inside it or from
 * @expo/ui. Its colors are Lumen's, from ui.tsx.
 */
function TodayWidget(props: WidgetFrame, env: WidgetEnvironment) {
  'widget';
  const dark = env.colorScheme === 'dark';
  const c = dark
    ? { bg: '#060510', text: '#F3F0F8', muted: '#9C98AA', accent: '#FFA54B', danger: '#F47B74' }
    : { bg: '#F5F4FA', text: '#11101A', muted: '#5E5B6B', accent: '#2639DB', danger: '#B63132' };
  const headline = props.headline || "Open OS for today's brief.";

  if (env.widgetFamily === 'accessoryInline') {
    return <Text modifiers={[privacySensitive()]}>{props.promise ? `${props.due} · ${props.promise}` : headline}</Text>;
  }
  if (env.widgetFamily === 'accessoryRectangular') {
    return (
      <VStack alignment="leading" spacing={1} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' }), containerBackground('clear', 'widget')]}>
        <Text modifiers={[font({ textStyle: 'headline' }), lineLimit(props.promise ? 1 : 3), privacySensitive()]}>{headline}</Text>
        {props.promise ? <Text modifiers={[font({ textStyle: 'caption' }), lineLimit(1), privacySensitive()]}>{props.promise}</Text> : null}
        {props.promise ? <Text modifiers={[font({ textStyle: 'caption' }), lineLimit(1)]}>{props.due}</Text> : null}
      </VStack>
    );
  }
  const small = env.widgetFamily === 'systemSmall';
  return (
    <VStack alignment="leading" spacing={4} modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'topLeading' }), containerBackground(c.bg, 'widget')]}>
      <Text modifiers={[font({ size: small ? 17 : 20, design: 'serif' }), foregroundStyle(c.text), lineLimit(props.promise ? (small ? 3 : 2) : 5), privacySensitive()]}>{headline}</Text>
      {props.detail ? <Text modifiers={[font({ size: 12, design: 'monospaced' }), foregroundStyle(c.accent), lineLimit(1)]}>{props.detail}</Text> : null}
      <Spacer />
      {props.promise ? <Text modifiers={[font({ size: 13, weight: 'medium' }), foregroundStyle(c.text), lineLimit(small ? 2 : 1), privacySensitive()]}>{props.promise}</Text> : null}
      {props.promise ? <Text modifiers={[font({ size: 12, design: 'monospaced' }), foregroundStyle(props.late ? c.danger : c.muted), lineLimit(1)]}>{props.due}</Text> : null}
    </VStack>
  );
}

/** A deadline on the Lock Screen and in the Dynamic Island: what's promised, and what's left to deliver.
 * Always dark: expo-widgets reports light here whatever the phone is set to. */
function DeadlineActivity(props: DeadlineFrame) {
  'widget';
  const c = { bg: '#0D0B19', text: '#F3F0F8', muted: '#9C98AA', accent: '#FFA54B' };
  const count = props.total ? `${props.done}/${props.total}` : '';
  const next = props.next ? `Next: ${props.next}` : props.total ? 'Everything is ready to deliver.' : '';
  return {
    banner: (
      <VStack alignment="leading" spacing={6} modifiers={[padding({ all: 16 }), frame({ maxWidth: Infinity, alignment: 'leading' }), activityBackgroundTint(c.bg)]}>
        <HStack>
          <Text modifiers={[font({ size: 12, design: 'monospaced' }), foregroundStyle(c.accent)]}>{`by ${props.by}`}</Text>
          <Spacer />
          <Text modifiers={[font({ size: 12, design: 'monospaced' }), foregroundStyle(c.muted)]}>{count ? `${count} delivered` : ''}</Text>
        </HStack>
        <Text modifiers={[font({ size: 20, design: 'serif' }), foregroundStyle(c.text), lineLimit(2), privacySensitive()]}>{props.promise}</Text>
        {next ? <Text modifiers={[font({ size: 14 }), foregroundStyle(c.muted), lineLimit(1), privacySensitive()]}>{next}</Text> : null}
      </VStack>
    ),
    compactLeading: <Image systemName="flag.fill" color="#FFA54B" size={13} />,
    compactTrailing: <Text modifiers={[font({ size: 13, design: 'monospaced' })]}>{count || props.by}</Text>,
    minimal: <Image systemName="flag.fill" color="#FFA54B" size={12} />,
    expandedCenter: <Text modifiers={[font({ size: 16, design: 'serif' }), lineLimit(2)]}>{props.promise}</Text>,
    expandedBottom: <Text modifiers={[font({ size: 13 }), lineLimit(1)]}>{[`by ${props.by}`, next].filter(Boolean).join(' · ')}</Text>,
  };
}

const today = createWidget('Today', TodayWidget);
const deadline = createLiveActivity('Deadline', DeadlineActivity);

export const liveSupported = true;

/** True while a deadline is on the Lock Screen. The user can swipe it away there, and iOS ends it after 8 hours. */
export function deadlineShowing(): boolean {
  try {
    return deadline.getInstances().length > 0;
  } catch {
    return false;
  }
}

/** Brings the widget and the Live Activity up to date. Either can fail without stopping the app. */
export function showGlance({ brief, goals, live }: Glance): void {
  try {
    today.updateTimeline(widgetTimeline(brief, goals, new Date()));
  } catch {
    // The widget keeps what it had.
  }
  try {
    const frame = live ? deadlineFrame(live) : null;
    for (const shown of deadline.getInstances()) {
      void (frame ? shown.update(frame) : shown.end('immediate')).catch(() => undefined);
    }
  } catch {
    // Live Activities are off in iOS Settings.
  }
}

/** Puts a goal's deadline on the Lock Screen, in place of any other. */
export async function startDeadline(goal: Goal): Promise<void> {
  const frame = deadlineFrame(goal);
  if (!frame) return;
  for (const shown of deadline.getInstances()) await shown.end('immediate').catch(() => undefined);
  try {
    deadline.start(frame);
  } catch {
    throw new Error('iOS didn\'t allow it. Turn on Live Activities for OS in the iPhone\'s Settings.');
  }
}
