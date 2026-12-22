import type { Draft, LyricLine, LyricWord, LyricsDocument } from '@shared/lyrics';
import { estimateLineMs, segment, wordWeight } from './words';

/**
 * The timing editor's model. Pure functions over a `Draft`: every edit returns a new draft, so
 * undo is just keeping the previous one. A draft can be half-timed; `draftToDocument` turns
 * whatever is timed into a playable `LyricsDocument` at any moment (that's the live preview).
 */

export type { Draft };
export type DraftLine = Draft['lines'][number];
export type DraftWord = DraftLine['words'][number];

const MIN_LINE_MS = 120;

/** When a line has plausibly finished: its last timed word, or an estimate from its length. */
function sungUntil(start: number, words: readonly DraftWord[]): number {
  const last = words.at(-1)?.startMs;
  return last !== null && last !== undefined && words.every((w) => w.startMs !== null)
    ? last + 600
    : start + estimateLineMs(words.length);
}

/** An explicit end closer than this to a newly tapped word is left over from old timing. */
const MIN_WORD_MS = 200;

/* ───────────── Building drafts ───────────── */

export function draftFromDocument(doc: LyricsDocument): Draft {
  return {
    trackKey: doc.trackKey,
    offsetMs: 0,
    source: doc.source,
    lines: doc.lines.map((l, i) => {
      // Documents only carry words when the file really timed them.
      const words = l.words?.length
        ? l.words.map(({ text, startMs, joined }): DraftWord => ({
            text,
            startMs,
            ...(joined ? { joined } : {}),
          }))
        : segment(l.text).map((w): DraftWord => ({ ...w, startMs: null }));
      // Keep an end only if it says something: when the line would end there anyway, leave it
      // open so it follows along when the line (or the next one) is re-timed.
      const natural = Math.min(doc.lines[i + 1]?.startMs ?? Infinity, sungUntil(l.startMs, words));
      return {
        text: l.text,
        startMs: l.startMs,
        endMs: Math.abs(natural - l.endMs) <= 50 ? null : l.endMs,
        words,
        ...(l.singer ? { singer: l.singer } : {}),
      };
    }),
  };
}

export function draftFromText(
  trackKey: string,
  lines: readonly string[],
  source: LyricsDocument['source'],
): Draft {
  return {
    trackKey,
    offsetMs: 0,
    source,
    lines: lines
      .map((t) => t.trim())
      .filter(Boolean)
      .map((text) => ({
        text,
        startMs: null,
        endMs: null,
        words: segment(text).map((w) => ({ ...w, startMs: null })),
      })),
  };
}

/* ───────────── Edits ───────────── */

const withLine = (d: Draft, i: number, fn: (l: DraftLine) => DraftLine): Draft => {
  const line = d.lines[i];
  if (!line) return d;
  const lines = d.lines.slice();
  lines[i] = fn(line);
  return { ...d, lines };
};

const round = (t: number) => Math.max(0, Math.round(t));

/** Set when line i starts. Word taps already made move with it. */
export function stampLine(d: Draft, i: number, t: number): Draft {
  return withLine(d, i, (l) => {
    const at = round(t);
    const delta = l.startMs === null ? 0 : at - l.startMs;
    return {
      ...l,
      startMs: at,
      endMs: l.endMs !== null && l.endMs + delta > at ? l.endMs + delta : null,
      words: l.words.map((w) => ({
        ...w,
        startMs: w.startMs === null ? null : round(w.startMs + delta),
      })),
    };
  });
}

/** Mark that line i has finished (a silence follows). */
export function endLine(d: Draft, i: number, t: number): Draft {
  return withLine(d, i, (l) =>
    l.startMs === null ? l : { ...l, endMs: Math.max(l.startMs + MIN_LINE_MS, round(t)) },
  );
}

export function clearLine(d: Draft, i: number): Draft {
  return withLine(d, i, (l) => ({
    ...l,
    startMs: null,
    endMs: null,
    words: l.words.map((w) => ({ ...w, startMs: null })),
  }));
}

/** Set when word wi of line li is sung. The first word also starts the line. */
export function stampWord(d: Draft, li: number, wi: number, t: number): Draft {
  return withLine(d, li, (l) => {
    if (!l.words[wi]) return l;
    const at = round(t);
    const words = l.words.slice();
    words[wi] = { ...words[wi]!, startMs: at };
    // Words are sung in order: any that now contradict this tap are cleared.
    words.forEach((w, k) => {
      if (w.startMs !== null && (k > wi ? w.startMs < at : k < wi && w.startMs > at))
        words[k] = { ...w, startMs: null };
    });
    const startMs = wi === 0 ? at : Math.min(l.startMs ?? at, at);
    // An end from the old timing can't come before (or right on) the word just sung.
    const endMs = l.endMs !== null && l.endMs < at + MIN_WORD_MS ? null : l.endMs;
    return { ...l, words, startMs, endMs };
  });
}

export function clearWord(d: Draft, li: number, wi: number): Draft {
  return withLine(d, li, (l) => {
    if (!l.words[wi] || l.words[wi].startMs === null) return l;
    const words = l.words.slice();
    words[wi] = { ...words[wi]!, startMs: null };
    // With its last timed word gone, nothing says when the line starts any more.
    if (words.every((w) => w.startMs === null)) return { ...l, words, startMs: null, endMs: null };
    return { ...l, words };
  });
}

/** Nudge line i (and its words and end) earlier/later. */
export function shiftLine(d: Draft, i: number, deltaMs: number): Draft {
  return withLine(d, i, (l) => {
    if (l.startMs === null) return l;
    const delta = Math.max(-l.startMs, Math.round(deltaMs));
    return {
      ...l,
      startMs: l.startMs + delta,
      endMs: l.endMs === null ? null : l.endMs + delta,
      words: l.words.map((w) => ({
        ...w,
        startMs: w.startMs === null ? null : round(w.startMs + delta),
      })),
    };
  });
}

export function setOffset(d: Draft, offsetMs: number): Draft {
  return { ...d, offsetMs: Math.round(offsetMs) };
}

/* ───────────── Queries ───────────── */

export const isTimed = (l: DraftLine) => l.startMs !== null;
export const timedCount = (d: Draft) => d.lines.filter(isTimed).length;
export const wordsTimed = (l: DraftLine) =>
  l.words.length > 0 && l.words.every((w) => w.startMs !== null);

/** Shorter gaps are only a breath between lines. */
const SILENCE_MS = 1500;

/** Lines whose explicit end leaves an audible silence before the next one. */
export function endsInSilence(d: Draft, i: number): boolean {
  const end = d.lines[i]?.endMs ?? null;
  if (end === null) return false;
  const next = Math.min(
    ...d.lines.map((l) => (l.startMs !== null && l.startMs >= end ? l.startMs : Infinity)),
  );
  return next - end >= SILENCE_MS;
}

/** The line playing at time t (by its tapped start), for highlighting. */
export function lineAt(d: Draft, t: number): number {
  let found = -1;
  let best = -Infinity;
  d.lines.forEach((l, i) => {
    if (l.startMs !== null && l.startMs + d.offsetMs <= t && l.startMs > best) {
      best = l.startMs;
      found = i;
    }
  });
  return found;
}

/* ───────────── To a playable document ───────────── */

/** Fill untapped words between tapped neighbours, weighted by word length. */
function fillWords(words: DraftWord[], start: number, end: number): LyricWord[] {
  // Inside the line and in order, whatever the taps say (an offset can push words before zero).
  let floor = start;
  const known = words.map((w, i) => {
    if (w.startMs === null) return i === 0 ? start : null;
    floor = Math.max(floor, w.startMs);
    return floor;
  });
  let i = 0;
  while (i < words.length) {
    if (known[i] !== null) {
      i++;
      continue;
    }
    const a = i - 1; // known (index 0 is always known)
    let b = i;
    while (b < words.length && known[b] === null) b++;
    const from = known[a]!;
    const to = b < words.length ? known[b]! : from + (end - from) * 0.86;
    const ws = words.slice(a, b).map((w) => wordWeight(w.text));
    const total = ws.reduce((x, y) => x + y, 0);
    let acc = 0;
    for (let k = a + 1; k < b; k++) {
      acc += ws[k - a - 1]!;
      known[k] = Math.round(from + ((to - from) * acc) / total);
    }
    i = b;
  }
  return words.map((w, k) => {
    const s = Math.min(known[k]!, end);
    const next = k + 1 < words.length ? Math.min(known[k + 1]!, end) : end;
    return {
      text: w.text,
      startMs: s,
      endMs: Math.max(s, next),
      ...(w.joined ? { joined: true } : {}),
    };
  });
}

export function draftToDocument(d: Draft, durationMs = Infinity): LyricsDocument {
  const timed = d.lines
    .filter(isTimed)
    .map((l) => ({ l, start: Math.max(0, l.startMs! + d.offsetMs) }))
    .sort((a, b) => a.start - b.start);

  const lines: LyricLine[] = timed.map(({ l, start }, i) => {
    const next = timed[i + 1]?.start ?? durationMs;
    const tapped = l.words.filter((w) => w.startMs !== null);
    const shifted = l.words.map((w) => ({
      ...w,
      startMs: w.startMs === null ? null : w.startMs + d.offsetMs,
    }));
    // Never past the next line: two lines on screen at once would fight for the eye.
    let end = Math.min(next, l.endMs !== null ? l.endMs + d.offsetMs : sungUntil(start, shifted));
    end = Math.min(
      Math.max(end, start + MIN_LINE_MS),
      Number.isFinite(durationMs) ? durationMs : end,
    );
    if (end <= start) end = start + MIN_LINE_MS;
    const hasWordTiming = tapped.length > 0;
    const words = hasWordTiming ? fillWords(shifted, start, end) : undefined;
    return {
      id: `${d.trackKey}-t${i}`,
      startMs: start,
      endMs: end,
      text: l.text,
      ...(words ? { words } : {}),
      ...(l.singer ? { singer: l.singer } : {}),
    };
  });

  const fullyWordTimed = timed.length > 0 && timed.every(({ l }) => wordsTimed(l));
  return {
    trackKey: d.trackKey,
    sync: lines.length === 0 ? 'none' : fullyWordTimed ? 'word' : 'line',
    lines,
    source: d.source,
  };
}
