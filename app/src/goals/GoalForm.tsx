import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { Api } from '../api';
import { draftMessage, nextFriday, shortDay, WHAT_LIMIT, WHO_LIMIT } from '../core/commit';
import { addDays, localDay, TEXT_LIMIT, type Goal } from '../core/goals';
import { Button, Chip, ErrorNote, F, Field, message, R, useColors } from '../ui';

/** A day picked with chips: this Friday, the Monday after it, the Friday after that, or a day either way. */
export function DayPicker({ day, onDay, days, min }: { day: string | null; onDay(day: string): void; days: string[]; min: string }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {days.map((d) => <Chip key={d} label={shortDay(d)} selected={day === d} onPress={() => onDay(d)} />)}
      <Chip label="− day" selected={false} accessibilityLabel="One day earlier" onPress={() => day && addDays(day, -1) >= min && onDay(addDays(day, -1))} />
      <Chip label="+ day" selected={false} accessibilityLabel="One day later" onPress={() => onDay(day && day >= min ? addDays(day, 1) : min)} />
    </View>
  );
}

/**
 * Who you want to become, and the circumstance that makes it necessary: who expects what, by when.
 * All four are needed, since a goal nobody is waiting for is the one that slips.
 */
export function GoalForm({ api, goal, picks = [], onSaved, onCancel }: { api: Api; goal: Goal | null; picks?: string[]; onSaved(): Promise<void>; onCancel: (() => void) | null }) {
  const c = useColors();
  const k = goal?.commitment;
  const now = new Date();
  const friday = nextFriday(now);
  // Only what's been typed here, so a change that arrives from Apple's apps meanwhile isn't undone by saving.
  const [typed, setTyped] = useState<{ text?: string; who?: string; what?: string; by?: string }>({});
  const { text, who, what, by } = { text: goal?.text ?? '', who: k?.who ?? '', what: k?.what ?? '', by: k?.by ?? (goal?.day && goal.day >= localDay(now) ? goal.day : friday), ...typed };
  const set = (change: typeof typed) => setTyped((t) => ({ ...t, ...change }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Offers a promise that fits the goal, without writing over one already there. */
  const suggest = (from: string) => {
    if (!from.trim()) return;
    api.suggestCommitment(from).then((s) => setTyped((t) => ((t.what ?? k?.what ?? '').trim() ? t : { ...t, what: s.what })), () => undefined);
  };
  const save = async () => {
    setBusy(true);
    try {
      await api.saveGoal({ ...(goal ? { id: goal.id } : {}), text, who, what, by });
      setError(null);
      await onSaved();
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };
  const ready = Boolean(text.trim() && who.trim() && what.trim() && by);
  const label = { color: c.text, fontFamily: F.sansMedium, fontSize: 14 } as const;
  return (
    <View style={{ gap: 14 }}>
      <Field label="I want to become…" value={text} onChangeText={(text) => set({ text })} onBlur={() => suggest(text)} maxLength={TEXT_LIMIT} placeholder="someone who ships in public" autoCapitalize="sentences" />
      {!text.trim() && picks.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {picks.map((p) => (
            <Pressable key={p} accessibilityRole="button" accessibilityLabel={`Use saved goal: ${p}`} onPress={() => { set({ text: p }); suggest(p); }} style={{ minHeight: 36, justifyContent: 'center', paddingHorizontal: 12, borderRadius: R.chip, borderWidth: 1, borderColor: c.line2 }}>
              <Text style={{ color: c.text, fontFamily: F.sans, fontSize: 14 }}>{`+ ${p}`}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <Text style={{ color: c.ink2, fontFamily: F.text, fontSize: 15, lineHeight: 22 }}>Change your circumstances first. Who could you promise something to, so this has to happen?</Text>
      <Field label="who will expect it" value={who} onChangeText={(who) => set({ who })} maxLength={WHO_LIMIT} placeholder="Ana, my team, the Thursday meetup" autoCapitalize="words" />
      <Field label="I'd like to…" value={what} onChangeText={(what) => set({ what })} maxLength={WHAT_LIMIT} placeholder="show you a working demo" />
      <View style={{ gap: 8 }}>
        <Text style={label}>{by ? `by ${shortDay(by)}` : 'by'}</Text>
        <DayPicker day={by} onDay={(by) => set({ by })} days={[friday, addDays(friday, 3), addDays(friday, 7)]} min={localDay(now)} />
      </View>
      {ready ? (
        <View style={{ backgroundColor: c.deep, borderRadius: R.control, padding: 12, gap: 4 }}>
          <Text style={{ color: c.muted, fontFamily: F.sans, fontSize: 13 }}>the message you'll send</Text>
          <Text style={{ color: c.text, fontFamily: F.text, fontSize: 15, lineHeight: 21 }}>{draftMessage({ who, what, by })}</Text>
        </View>
      ) : null}
      <ErrorNote message={error} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}><Button label="save" busy={busy} disabled={!ready} onPress={() => void save()} /></View>
        {onCancel ? <View style={{ flex: 1 }}><Button label="cancel" variant="secondary" disabled={busy} onPress={onCancel} /></View> : null}
      </View>
    </View>
  );
}
