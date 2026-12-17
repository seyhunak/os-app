import { Capsule, HStack, Image, ProgressView, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import { accessibilityHidden, accessibilityLabel, activityBackgroundTint, containerBackground, font, foregroundStyle, frame, lineLimit, padding, privacySensitive, progressViewStyle, tint } from '@expo/ui/swift-ui/modifiers';
import { after, createLiveActivity, createWidget, type LiveActivityEnvironment, type WidgetEnvironment } from 'expo-widgets';
import type { Goal } from './core/goals';
import type { Glance } from './core/os';
import { deadlineFrame, GOALS_URL, nextMidnight, widgetTimeline, type DeadlineFrame, type WidgetFrame } from './glance';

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

/** A deadline on the Lock Screen, in the Dynamic Island and on an Apple Watch: what's promised, and
 * what's left to deliver. Always dark: expo-widgets reports light here whatever the phone is set to. */
function DeadlineActivity(props: DeadlineFrame, env: LiveActivityEnvironment) {
  'widget';
  const c = { bg: '#0D0B19', text: '#F3F0F8', muted: '#9C98AA', accent: '#FFA54B', track: '#3A3650', danger: '#F47B74', ok: '#7FD1A0' };
  // Stale means midnight has passed since the app last wrote this.
  const when = env.isStale ? props.whenNext : props.when;
  const short = env.isStale ? props.shortNext : props.short;
  const tone = props.delivered ? c.ok : short === 'late' ? c.danger : c.accent;
  const icon = props.delivered ? 'checkmark' : 'flag.fill';
  const count = props.total ? `${props.done} of ${props.total}` : '';
  const next = props.delivered ? '' : props.next ? `Next: ${props.next}` : props.total ? 'Everything is ready to deliver.' : '';
  const bar = props.total ? (
    <HStack spacing={4} modifiers={[accessibilityHidden()]}>
      {Array.from({ length: props.total }, (_, i) => (
        <Capsule key={i} modifiers={[foregroundStyle(props.delivered || i < props.done ? tone : c.track), frame({ height: 5 })]} />
      ))}
    </HStack>
  ) : null;
  const ring = props.total && !props.delivered ? (
    <ProgressView value={props.done / props.total} modifiers={[progressViewStyle('circular'), tint(tone), frame({ width: 20, height: 20 })]} />
  ) : <Image systemName={icon} color={tone} size={13} />;
  return {
    banner: (
      <VStack alignment="leading" spacing={8} modifiers={[padding({ all: 16 }), frame({ maxWidth: Infinity, alignment: 'leading' }), activityBackgroundTint(c.bg)]}>
        <HStack spacing={6}>
          <Image systemName={icon} color={tone} size={12} />
          <Text modifiers={[font({ size: 14, weight: 'semibold' }), foregroundStyle(tone), lineLimit(1)]}>{when}</Text>
          <Spacer />
          {count && !props.delivered ? <Text modifiers={[font({ size: 14 }), foregroundStyle(c.muted), accessibilityLabel(`${count} ready`)]}>{count}</Text> : null}
        </HStack>
        <Text modifiers={[font({ size: 20, design: 'serif' }), foregroundStyle(c.text), lineLimit(2), privacySensitive()]}>{props.promise}</Text>
        {bar}
        {next ? <Text modifiers={[font({ size: 14 }), foregroundStyle(c.muted), lineLimit(1), privacySensitive()]}>{next}</Text> : null}
      </VStack>
    ),
    bannerSmall: (
      <VStack alignment="leading" spacing={4} modifiers={[padding({ all: 10 }), frame({ maxWidth: Infinity, alignment: 'leading' }), activityBackgroundTint(c.bg)]}>
        <Text modifiers={[font({ size: 13, weight: 'semibold' }), foregroundStyle(tone), lineLimit(1)]}>{when}</Text>
        <Text modifiers={[font({ size: 15 }), foregroundStyle(c.text), lineLimit(2), privacySensitive()]}>{props.promise}</Text>
        {bar}
      </VStack>
    ),
    compactLeading: ring,
    compactTrailing: <Text modifiers={[font({ size: 14, weight: 'medium' }), foregroundStyle(tone), lineLimit(1)]}>{short}</Text>,
    minimal: ring,
    expandedLeading: <Text modifiers={[font({ size: 14, weight: 'semibold' }), foregroundStyle(tone), lineLimit(1), padding({ leading: 6 })]}>{when}</Text>,
    expandedTrailing: <Text modifiers={[font({ size: 14 }), foregroundStyle(c.muted), lineLimit(1), padding({ trailing: 6 })]}>{props.delivered ? '' : count}</Text>,
    expandedBottom: (
      <VStack alignment="leading" spacing={8} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' }), padding({ horizontal: 6 })]}>
        <Text modifiers={[font({ size: 18, design: 'serif' }), foregroundStyle(c.text), lineLimit(2), privacySensitive()]}>{props.promise}</Text>
        {bar}
        {next ? <Text modifiers={[font({ size: 14 }), foregroundStyle(c.muted), lineLimit(1), privacySensitive()]}>{next}</Text> : null}
      </VStack>
    ),
  };
}

const today = createWidget('Today', TodayWidget);
const deadline = createLiveActivity('Deadline', DeadlineActivity);

export const liveSupported = true;

/** How long the Lock Screen says a goal was delivered before the card goes. */
const DELIVERED_MS = 10 * 60_000;

/** True while a deadline is on the Lock Screen. The user can swipe it away there, and iOS ends it after 8 hours. */
export function deadlineShowing(): boolean {
  try {
    return deadline.getInstances().length > 0;
  } catch {
    return false;
  }
}

/** Brings the widget and the Live Activity up to date. Either can fail without stopping the app. */
export function showGlance({ brief, goals, live, delivered }: Glance): void {
  const now = new Date();
  try {
    today.updateTimeline(widgetTimeline(brief, goals, now));
  } catch {
    // The widget keeps what it had.
  }
  try {
    const frame = live ? deadlineFrame(live, now) : null;
    const ending = delivered ? deadlineFrame(delivered, now) : null;
    for (const shown of deadline.getInstances()) {
      void (frame ? shown.update(frame, nextMidnight(now))
        : ending ? shown.end(after(new Date(now.getTime() + DELIVERED_MS)), ending)
        : shown.end('immediate')).catch(() => undefined);
    }
  } catch {
    // Live Activities are off in iOS Settings.
  }
}

/** Puts a goal's deadline on the Lock Screen, in place of any other. */
export async function startDeadline(goal: Goal): Promise<void> {
  const now = new Date();
  const frame = deadlineFrame(goal, now);
  if (!frame) return;
  for (const shown of deadline.getInstances()) await shown.end('immediate').catch(() => undefined);
  try {
    deadline.start(frame, GOALS_URL, nextMidnight(now));
  } catch {
    throw new Error('iOS didn\'t allow it. Turn on Live Activities for OS in the iPhone\'s Settings.');
  }
}
