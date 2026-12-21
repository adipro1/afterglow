import type { LyricWord } from '@shared/lyrics';

/** A word of a line, and whether it follows the previous one without a space (Japanese, Thai…). */
export interface Token {
  text: string;
  joined?: true;
}

/** Scripts written without spaces between words. */
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

const segmenter =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter(undefined, { granularity: 'word' })
    : null;

/**
 * Split a lyric line into words. Spaces separate words where the script uses them; elsewhere the
 * system's own dictionary finds the words. Punctuation stays on the word it belongs to.
 */
export function segment(text: string): Token[] {
  const out: Token[] = [];
  for (const chunk of text.split(/\s+/).filter(Boolean)) {
    if (!segmenter || !UNSPACED.test(chunk)) {
      out.push({ text: chunk });
      continue;
    }
    const parts: string[] = [];
    let opening = '';
    for (const s of segmenter.segment(chunk)) {
      if (s.isWordLike) {
        parts.push(opening + s.segment);
        opening = '';
      } else if (/^[\p{Ps}\p{Pi}]/u.test(s.segment) || !parts.length) opening += s.segment;
      else parts[parts.length - 1] += s.segment;
    }
    if (opening) {
      if (parts.length) parts[parts.length - 1] += opening;
      else parts.push(opening);
    }
    parts.forEach((p, i) => out.push(i ? { text: p, joined: true } : { text: p }));
  }
  return out;
}

export const tokenize = (text: string): string[] => segment(text).map((w) => w.text);

/** Put words back together as the line was written. */
export const joinWords = (words: readonly { text: string; joined?: boolean }[]): string =>
  words.map((w, i) => (i && !w.joined ? ' ' : '') + w.text).join('');

/** How long a word takes to sing, relative to others: its length plus a fixed beat. */
export const wordWeight = (w: string): number => w.replace(/[^\p{L}\p{N}\p{M}]/gu, '').length + 1.5;

/**
 * Spread word timings across a line, weighted by word length, the way a singer stretches
 * longer words. Used when a source only has line timing, and for the demo songs.
 */
export function distributeWords(text: string, startMs: number, endMs: number): LyricWord[] {
  const tokens = segment(text);
  if (!tokens.length) return [];
  const weights = tokens.map((w) => wordWeight(w.text));
  const total = weights.reduce((a, b) => a + b, 0);
  const span = (endMs - startMs) * 0.86; // the last word rings out
  const words: LyricWord[] = [];
  let t = startMs;
  tokens.forEach((w, i) => {
    const d = (span * weights[i]!) / total;
    words.push({ ...w, startMs: Math.round(t), endMs: Math.round(t + d) });
    t += d;
  });
  words[words.length - 1]!.endMs = endMs;
  return words;
}

/**
 * How long a line of `words` words is probably sung for, when the source only says when it
 * starts. Roughly 2.4 words a second plus a held last note, within sensible bounds.
 */
export function estimateLineMs(wordCount: number): number {
  return Math.max(1200, Math.min(7000, 600 + wordCount * 420));
}
