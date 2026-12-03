// Runs the app's real brief composer against each free OpenRouter model and reports what came back.
// Usage, from app/: OPENROUTER_API_KEY=... npx tsx scripts/probe-free-models.ts [deny|allow]
import { createOpenRouterComposer } from '../src/core/compose';

const key = process.env.OPENROUTER_API_KEY!;
const policy = process.argv[2] === 'allow' ? 'allow' : 'deny';
const CANDIDATES = (process.env.MODELS ?? [
  'nvidia/nemotron-3-ultra-550b-a55b:free',
  'google/gemma-4-31b-it:free',
  'nvidia/nemotron-3.5-super-vl:free',
  'baidu/ernie-5.5-flash-preview:free',
  'google/gemma-4-26b-a4b-it:free',
  'recursive/flint-v1.1:free',
  'particle-ai/particle-1:free',
  'nvidia/nemotron-3.5-lightning:free',
  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
  'scaledown/toolcall:free',
  'liquid/lfm-3-1.7b:free',
].join(',')).split(',');

const input = {
  kind: 'morning' as const,
  date: '2026-12-03',
  time: '08:00',
  weekday: 'Thursday',
  timezone: 'Europe/London',
  energyPeak: 'standard',
  goals: 'Wish: Ship the OS beta to 20 testers this week\nOutcome: Real feedback before the holidays\nObstacle: Getting pulled into email\nPlan: If I open email before 11, then I close it and open the release checklist',
  previousNote: 'Pat is waiting on the invoice figures.',
  updates: [{ at: '2 Dec, 17:40', text: 'Fixed the login bug, release notes half done.' }],
  facts: {
    gmail: [
      { from: 'Pat Lee', subject: 'Invoice question', snippet: 'Can you send the figures for November before Friday?', date: '2026-12-02T16:10:00Z', unread: true },
      { from: 'TestFlight', subject: 'Build 41 is ready to test', snippet: 'Your build has finished processing.', date: '2026-12-03T06:02:00Z', unread: true },
      { from: 'Newsletter', subject: '10 productivity hacks', snippet: 'Hack number 4 will surprise you', date: '2026-12-03T05:00:00Z', unread: true },
    ],
    googlecalendar: [
      { title: 'Beta tester onboarding call', start: '2026-12-03T14:00:00Z', end: '2026-12-03T14:30:00Z' },
      { title: 'Dentist', start: '2026-12-03T17:00:00Z', end: '2026-12-03T17:45:00Z' },
    ],
  },
  sources: [
    { toolkit: 'gmail', name: 'Gmail', status: 'live' as const, items: 3 },
    { toolkit: 'googlecalendar', name: 'Google Calendar', status: 'live' as const, items: 2 },
  ],
};

let candidate = '';
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string, init: RequestInit) => {
  const body = JSON.parse(String(init.body));
  body.model = candidate;
  delete body.models;
  body.reasoning = { exclude: true };
  body.max_tokens = 16_000;
  body.provider = { data_collection: policy, allow_fallbacks: true };
  return realFetch(url, { ...init, headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${key}` }, body: JSON.stringify(body) });
}) as typeof fetch;

for (const model of CANDIDATES) {
  candidate = model;
  const started = Date.now();
  try {
    const text = await createOpenRouterComposer(key, { sleep: async () => undefined })(input as never);
    const secs = ((Date.now() - started) / 1000).toFixed(1);
    const sections = (text.match(/^### /gm) ?? []).length;
    const ranked = /invoice|pat/i.test(text) && /beta|testflight|build/i.test(text);
    const noise = /productivity hacks/i.test(text);
    console.log(`OK   ${model} ${secs}s chars=${text.length} sections=${sections} mentionsKeyItems=${ranked} newsletterInFocus=${noise}`);
    await import('node:fs').then((fs) => fs.writeFileSync(`/tmp/probe-${policy}-${model.replace(/[/:]/g, '_')}.md`, text));
  } catch (e) {
    console.log(`FAIL ${model} ${((Date.now() - started) / 1000).toFixed(1)}s ${e instanceof Error ? e.message.slice(0, 160) : e}`);
  }
}
