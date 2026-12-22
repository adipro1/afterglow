import { describe, expect, it } from 'vitest';
import { LyricsDocumentSchema, type Draft } from '@shared/lyrics';
import { analyseStructure } from '@/interpret/structure';
import { parseLrc, parseSrt, toLrc } from '@/lyrics/formats';
import {
  clearWord,
  draftFromDocument,
  draftFromText,
  draftToDocument,
  setOffset,
  shiftLine,
  stampLine,
  stampWord,
} from '@/lyrics/timing';

/** Faults found by the second and third independent reviews; each of these failed before its fix. */

const asDoc = (p: ReturnType<typeof parseLrc>) => ({
  trackKey: 'k',
  sync: p.sync,
  lines: p.lines,
  source: { provider: 'imported' as const },
});
const starts = (d: Draft, i = 0) => d.lines[i]!.words.map((w) => w.startMs);

describe('timing', () => {
  it('can always be saved, however far lyrics are moved', () => {
    const src = '[00:00.20]<00:00.20>a <00:00.40>b <00:00.90>c\n[00:03.00]<00:03.00>d <00:03.50>e';
    const draft = draftFromDocument(asDoc(parseLrc(src)));
    for (const by of [-300, -1000, -5000, 0, 700]) {
      for (const d of [setOffset(draft, by), shiftLine(draft, 0, by), shiftLine(draft, 1, by)]) {
        const doc = draftToDocument(d, 60_000);
        expect(LyricsDocumentSchema.safeParse(doc).success, `${by} ms`).toBe(true);
        for (const l of doc.lines) {
          const times = l.words!.map((w) => w.startMs);
          expect(times).toEqual([...times].sort((a, b) => a - b));
          expect(times[0]).toBeGreaterThanOrEqual(l.startMs);
        }
      }
    }
  });

  it('keeps word times in order when words are tapped again out of order', () => {
    let d = draftFromText('k', ['one two three'], { provider: 'imported' });
    d = stampWord(d, 0, 0, 5000);
    d = stampWord(d, 0, 1, 5500);
    d = stampWord(d, 0, 2, 3000);
    expect(starts(d)).toEqual([null, null, 3000]);
    const w = draftToDocument(d).lines[0]!.words!.map((x) => x.startMs);
    expect(w).toEqual([...w].sort((a, b) => a - b));
  });

  it('taking back the only word tap leaves the line untimed; other lines are not touched', () => {
    let d = draftFromText('k', ['one two', 'three'], { provider: 'imported' });
    d = clearWord(stampWord(d, 0, 0, 5000), 0, 0);
    expect(d.lines[0]!.startMs).toBeNull();
    d = clearWord(stampLine(d, 0, 4000), 0, 1); // timed as a line: no word tap to take back
    expect(d.lines[0]!.startMs).toBe(4000);
  });
});

describe('subtitle files', () => {
  const cue = (n: number, a: string, b: string, t: string) =>
    `${n}\n00:00:${a},000 --> 00:00:${b},000\n${t}`;

  it('reads files without empty lines between cues', () => {
    const p = parseSrt([cue(1, '05', '08', 'Hello there'), cue(2, '09', '12', 'Bye')].join('\n'));
    expect(p.lines.map((l) => [l.startMs, l.text])).toEqual([
      [5000, 'Hello there'],
      [9000, 'Bye'],
    ]);
    // A lyric that is only a number is still a lyric.
    expect(parseSrt(cue(1, '05', '08', '99')).lines[0]!.text).toBe('99');
  });

  it('keeps the original when every cue has a translation at the same time', () => {
    const p = parseSrt(
      ['05', '10', '15']
        .flatMap((s, i) => [
          cue(i * 2 + 1, s, String(Number(s) + 3), `original ${i}`),
          cue(i * 2 + 2, s, String(Number(s) + 3), `translated ${i}`),
        ])
        .join('\n\n'),
    );
    expect(p.lines.map((l) => l.text)).toEqual(['original 0', 'original 1', 'original 2']);
    expect(p.lines[0]!.endMs).toBe(8000);
    expect(p.warnings.join()).toMatch(/translation/);
  });
});

it('whatever a file contains, the result can be saved', () => {
  const lrc = '[00:05.00]Kept here\n[00:09.00]And found again';
  for (const p of [
    parseLrc(lrc),
    parseLrc(`${lrc}\n[00:20.00]`),
    parseLrc('[00:05.00]<00:05.00>one <00:06.00>two'),
    parseLrc('[00:05.00]a\n[00:05.00]b\n[00:05.00]'),
    parseSrt('1\n00:00:05,000 --> 00:00:08,000\nHello'),
  ])
    expect(LyricsDocumentSchema.safeParse(asDoc(p)).success).toBe(true);
});

it('exported lyrics come back with the same line ends, long held lines included', () => {
  const line = (startMs: number, endMs: number, text: string, i: number) => ({
    id: `l${i}`,
    startMs,
    endMs,
    text,
  });
  const lines = [
    line(1000, 11_000, 'Hold', 0),
    line(11_000, 12_000, 'Now a much longer line sung quickly', 1),
    line(12_300, 20_000, 'Stay', 2),
    line(26_000, 27_000, 'End', 3),
  ];
  const back = parseLrc(toLrc({ sync: 'line', lines })).lines;
  expect(back.map((l) => [l.startMs, l.endMs])).toEqual(lines.map((l) => [l.startMs, l.endMs]));
});

it('exports word timing for the lines that have it, even if others do not', () => {
  const src =
    '[00:05.00]<00:05.00>one <00:05.50>two <00:05.70>\n[00:09.00]Ooh\n[00:12.00]<00:12.00>end <00:12.20>';
  const first = parseLrc(src).lines;
  const back = parseLrc(toLrc({ sync: 'line', lines: first })).lines;
  expect(back.map((l) => l.words?.length ?? 0)).toEqual([2, 0, 1]);
  expect(back.map((l) => [l.startMs, l.endMs])).toEqual(first.map((l) => [l.startMs, l.endMs]));
  expect(back[0]!.endMs).toBe(5700);
});

it('says nothing about the headers and notes of an ordinary WebVTT file', () => {
  const p = parseSrt(
    'WEBVTT\nKind: captions\nLanguage: en\n\nNOTE\nmade by hand\n\nSTYLE\n::cue { color: red }\n\n00:05.000 --> 00:07.000\nHello',
  );
  expect(p.warnings).toEqual([]);
  expect(p.lines.map((l) => l.text)).toEqual(['Hello']);
});

describe('analyses the longest lyrics allowed without a noticeable pause', () => {
  const texts: [string, (i: number) => string][] = [
    ['nearly the same lines', (i) => `the line of the song number ${i} goes on`],
    ['all different lines', (i) => `w${i} w${i * 7} the w${i % 90} and w${i % 50} of w${i % 11}`],
  ];
  const cases = texts.flatMap(([name, text]) =>
    [500, 2500].map((sung) => ({ name, text, sung, pauses: sung === 500 ? 'with' : 'without' })),
  );
  it.each(cases)('$name, $pauses pauses', ({ text, sung }) => {
    const lines = Array.from({ length: 5000 }, (_, i) => ({
      id: `l${i}`,
      startMs: i * 3000,
      endMs: i * 3000 + (i % 4 === 3 ? sung : 2500),
      text: i % 7 === 0 ? 'the chorus comes around again' : text(i),
    }));
    const t0 = performance.now();
    expect(analyseStructure(lines, 15_000_000).length).toBeGreaterThan(0);
    expect(performance.now() - t0).toBeLessThan(900); // up to 4300 ms before
  });
});
