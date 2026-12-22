import { describe, expect, it } from 'vitest';
import { distributeWords, joinWords, segment, tokenize } from '@/lyrics/words';
import { localInterpreter } from '@/interpret/interpreter';
import { directSong } from '@/director/director';
import { registry } from '@/visualizations/registry';

describe('words in any script', () => {
  it('splits on spaces where the language uses them', () => {
    expect(tokenize("  Don't  go,  not yet ")).toEqual(["Don't", 'go,', 'not', 'yet']);
    expect(tokenize('لا تذهب الآن')).toHaveLength(3);
  });

  it('finds words in languages written without spaces, and puts them back exactly', () => {
    for (const text of [
      '夜の街で、君を待っている。',
      '「行かないで」と言った',
      '我在夜里等你',
      'ฉันรอเธออยู่',
    ]) {
      const parts = segment(text);
      expect(parts.length).toBeGreaterThan(1);
      expect(joinWords(parts)).toBe(text);
      expect(parts.every((p) => /[\p{L}\p{N}]/u.test(p.text))).toBe(true);
    }
    expect(joinWords(segment('明日 see you 東京で'))).toBe('明日 see you 東京で');
  });

  it('gives line-synced lyrics a rhythm covering the whole line', () => {
    const w = distributeWords('夜の街で待っている', 1000, 4000);
    expect(w[0]!.startMs).toBe(1000);
    expect(w.at(-1)!.endMs).toBe(4000);
    for (let i = 1; i < w.length; i++) expect(w[i]!.startMs).toBeGreaterThan(w[i - 1]!.startMs);
  });
});

describe('songs whose words are not recognised', () => {
  const chorus = ['夜の街で君を待つ', '帰らないで', '朝が来るまで', 'ここにいて'];
  const verse = (n: number) =>
    ['窓の外を見ていた', '遠い声が聞こえる', '静かな部屋の中', '時計だけが動く'].map(
      (l) => `${l}${n}番`,
    );
  const all = [...verse(1), ...chorus, ...verse(2), ...chorus];
  const lines = all.map((text, i) => {
    const startMs = 5000 + i * 4000 + Math.floor(i / 4) * 4000;
    return { id: `l${i}`, startMs, endMs: startMs + 3500, text };
  });
  const doc = { trackKey: 'k', sync: 'line' as const, lines, source: { provider: 'test' } };

  it('still find the chorus and give it its own scene', () => {
    const interp = localInterpreter.interpret(doc, { durationMs: 100_000 });
    expect(interp.sections.filter((s) => s.kind === 'chorus')).toHaveLength(2);
    const plan = directSong(
      interp,
      lines,
      registry.map((v) => v.meta),
    );
    expect(new Set(plan.cues.map((c) => c.sceneId)).size).toBeGreaterThan(1);
  });
});
