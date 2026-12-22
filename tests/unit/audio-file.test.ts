import { describe, expect, it } from 'vitest';
import { describeAudioFile, soundRange } from '@/playback/audio-file';

/** Files made of numbers, not music: only their structure matters here. */
const noise = (n: number, seed: number) => {
  let x = seed;
  return Uint8Array.from({ length: n }, () => (x = (x * 1103515245 + 12345) & 0x7fffffff) >> 16);
};
const text = (s: string) => new TextEncoder().encode(s);
const num = (v: number, little = false) => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, v, little);
  return b;
};
const join = (...p: Uint8Array[]) => Uint8Array.from(p.flatMap((x) => [...x]));
const file = (name: string, ...p: Uint8Array[]) => new File([join(...p)], name);
const keyOf = async (f: File) => (await describeAudioFile(f)).key;

const wav = (sound: Uint8Array, ...extra: Uint8Array[]) => [
  text('RIFF'),
  num(36 + sound.length, true),
  text('WAVEfmt '),
  num(16, true),
  new Uint8Array(16),
  ...extra,
  text('data'),
  num(sound.length, true),
  sound,
];
const id3v2 = (n: number) =>
  join(text('ID3'), Uint8Array.of(4, 0, 0, 0, 0, n >> 7, n & 127), new Uint8Array(n));
const id3v1 = join(text('TAG'), new Uint8Array(125).fill(65));
const flac = (tag: Uint8Array, sound: Uint8Array) => [
  text('fLaC'),
  Uint8Array.of(0, 0, 0, 34),
  new Uint8Array(34),
  Uint8Array.of(0x84, 0, tag.length >> 8, tag.length & 255),
  tag,
  sound,
];
const m4a = (tags: Uint8Array, sound: Uint8Array) => [
  num(16),
  text('ftypM4A '),
  num(0),
  num(8 + tags.length),
  text('moov'),
  tags,
  num(8 + sound.length),
  text('mdat'),
  sound,
];

/** An Ogg page: its number and checksum depend on the pages before it. */
const page = (time: number, seq: number, body: Uint8Array) => {
  const lens = [...Array<number>(Math.floor(body.length / 255)).fill(255), body.length % 255];
  return join(
    text('OggS'),
    Uint8Array.of(0, 0),
    num(time, true),
    num(0),
    num(42),
    num(seq, true),
    num(seq * 7919 + body.length),
    Uint8Array.of(lens.length, ...lens),
    body,
  );
};
const opus = (tag: Uint8Array, sound: Uint8Array) => {
  const tags: Uint8Array[] = [];
  for (let i = 0; i < tag.length; i += 60_000) tags.push(tag.subarray(i, i + 60_000));
  const out = [page(0, 0, text('OpusHead')), ...tags.map((t, i) => page(0, 1 + i, t))];
  for (let i = 0; i * 4000 < sound.length; i++)
    out.push(page(960 * (i + 1), out.length, sound.subarray(i * 4000, i * 4000 + 4000)));
  return out;
};
const el = (id: number[], body: Uint8Array) =>
  join(
    Uint8Array.from([...id, 0x10 | 0]),
    num(0).subarray(0, 0),
    new Uint8Array([body.length >> 16, body.length >> 8, body.length].map((v) => v & 255)),
    body,
  );
const webm = (tag: Uint8Array, sound: Uint8Array) => [
  el([0x1a, 0x45, 0xdf, 0xa3], text('webm')),
  Uint8Array.of(0x18, 0x53, 0x80, 0x67, 0x01, 255, 255, 255, 255, 255, 255, 255),
  el([0x12, 0x54, 0xc3, 0x67], tag),
  el([0x1f, 0x43, 0xb6, 0x75], sound.subarray(0, 200_000)),
  el([0x1f, 0x43, 0xb6, 0x75], sound.subarray(200_000)),
];
const ape = (n: number) => {
  const size = num(n + 32, true);
  return join(
    new Uint8Array(n),
    text('APETAGEX'),
    num(2000, true),
    size,
    num(1, true),
    new Uint8Array(12),
  );
};

describe('song identity', () => {
  it('tells apart songs that end in the same silence', async () => {
    const silence = new Uint8Array(600_000);
    const a = await keyOf(file('a.wav', ...wav(join(noise(300_000, 1), silence))));
    const b = await keyOf(file('b.wav', ...wav(join(noise(300_000, 2), silence))));
    expect(a).toMatch(/^sound:/);
    expect(a).not.toBe(b);
    const [c, d] = [noise(400_000, 4), noise(400_000, 5)];
    for (const make of [opus, webm])
      expect(await keyOf(file('c', ...make(text('x'), c)))).not.toBe(
        await keyOf(file('d', ...make(text('x'), d))),
      );
  });

  it('tells apart songs that differ only in length', async () => {
    const s = new Uint8Array(500_000);
    expect(await keyOf(file('a.wav', ...wav(s)))).not.toBe(
      await keyOf(file('b.wav', ...wav(s.subarray(0, 499_000)))),
    );
  });

  it('stays the same when a file is renamed or its tags are edited', async () => {
    const s = noise(400_000, 7);
    const same = async (...files: File[]) =>
      expect(new Set(await Promise.all(files.map(keyOf))).size).toBe(1);
    await same(
      file('a.mp3', s),
      file('renamed.mp3', s),
      file('a.mp3', s, id3v1),
      file('a.mp3', id3v2(3000), s, id3v1),
    );
    await same(file('a.flac', ...flac(text('x'), s)), file('a.flac', ...flac(text('longer'), s)));
    await same(file('a.m4a', ...m4a(text('x'), s)), file('a.m4a', ...m4a(text('longer!'), s)));
    await same(
      file('a.opus', ...opus(text('x'), s)),
      file('a.opus', ...opus(text('a longer title'), s)),
      file('a.opus', ...opus(noise(150_000, 3), s)), // with a cover
    );
    await same(file('a.webm', ...webm(text('x'), s)), file('a.webm', ...webm(text('longer'), s)));
    await same(
      file('a.mp3', s),
      file('a.mp3', id3v2(500), id3v2(90), s),
      file('a.mp3', s, ape(64), id3v1),
      file('a.mp3', s, id3v1, ape(64)),
    );
    const list = join(text('LIST'), num(4, true), text('INFO'));
    await same(file('a.wav', ...wav(s)), file('a.wav', ...wav(s, list)));
  });

  it('copes with cut-off and misleading files', async () => {
    for (const bad of [
      new Uint8Array(0),
      text('RIFF'),
      join(text('fLaC'), new Uint8Array(3)),
      join(num(4), text('ftyp'), new Uint8Array(4000)),
      join(text('ID3'), Uint8Array.of(4, 0, 0, 127, 127, 127, 127), new Uint8Array(4000)),
    ]) {
      const [from, to] = await soundRange(file('x', bad));
      expect(from).toBeLessThanOrEqual(to);
      expect(await keyOf(file('x.mp3', bad))).toBeTruthy();
    }
  });
});
