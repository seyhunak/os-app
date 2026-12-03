/**
 * Voice: Phonon reads a brief aloud on this phone, so nothing is sent anywhere.
 * This file has no React Native imports, so the tests run it as is.
 */

/**
 * Phonon 31m, Gradium's on-device text to speech (Apache 2.0), as the Core ML bundle from the
 * xn-ptts release that the app's native module is built from. English only. It runs on the
 * Neural Engine, much faster than it plays, and sends nothing anywhere.
 */
export const PHONON_RELEASE = '0.8.0';
export const PHONON_MODEL = {
  url: `https://github.com/gradium-ai/xn-ptts/releases/download/v${PHONON_RELEASE}/phonon-31m-en-coreml.zip`,
  bytes: 94_440_629,
} as const;

/** The everyday voices of the 38 in the bundle, leaving out the characters (dragons, ogres). */
export const PHONON_VOICES = [
  ['default', 'Phonon', 'US'],
  ['Harper', 'Harper', 'US'],
  ['Hadley', 'Hadley', 'US'],
  ['Everly', 'Everly', 'US'],
  ['Preston', 'Preston', 'US'],
  ['Miles', 'Miles', 'US'],
  ['Trevor', 'Trevor', 'US'],
  ['Maeve', 'Maeve', 'UK'],
  ['Imogen', 'Imogen', 'UK'],
  ['Bryony', 'Bryony', 'UK'],
  ['Edwin', 'Edwin', 'UK'],
  ['Hugh', 'Hugh', 'UK'],
  ['Spencer', 'Spencer', 'UK'],
] as const;
export type PhononVoice = (typeof PHONON_VOICES)[number][0];
export const DEFAULT_PHONON_VOICE: PhononVoice = 'default';
export const isPhononVoice = (value: unknown): value is PhononVoice => PHONON_VOICES.some(([id]) => id === value);
export const phononVoiceName = (id: PhononVoice) => PHONON_VOICES.find(([v]) => v === id)![1];

/** Phonon streams as it speaks, so a whole brief is fine; this only guards against a runaway one. */
export const PHONON_MAX_CHARS = 20_000;

/**
 * A brief, as it should sound. Markdown marks, links, emoji and score readouts are dropped, and
 * every line ends in a pause, so the voice doesn't run headings into the next sentence.
 */
export function speechText(markdown: string, max = PHONON_MAX_CHARS): string {
  const lines = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .split('\n')
    .map((line) => line
      .replace(/^\s{0,3}>\s?/, '')
      .replace(/^\s*#{1,6}\s+/, '')
      .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]/g, '$1:')
      .replace(/\[([^\]]+)\]/g, '$1:')
      .replace(/https?:\/\/\S+/g, '')
      .replace(/[*_~`]+/g, '')
      .replace(/\|\s*Score:\s*\d+/gi, '')
      .replace(/\s*\|\s*/g, '. ')
      .replace(/\s*(?:→|->|=>)\s*/g, ': ')
      .replace(/\p{Extended_Pictographic}️?/gu, '')
      .replace(/\s+/g, ' ')
      .trim())
    .filter((line) => line && !/^[-=_*\s]+$/.test(line))
    .map((line) => (/[.!?:;]$/.test(line) ? line : `${line}.`));
  const text = lines.join('\n');
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('\n'));
  return (end > max / 2 ? cut.slice(0, end + 1) : cut).trim();
}
