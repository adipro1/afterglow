import { localTrackKey, type LocalAudioFile } from './local-file-source';

/**
 * What a user's audio file says about itself: title, artist, album, embedded cover, and a
 * fingerprint of the sound that stays the same when the file is renamed or its tags are edited,
 * so its lyrics stay attached. Everything is read in this window; nothing is sent anywhere.
 */

const SLICE = 64 * 1024;

const bytesAt = async (file: File, from: number, n: number) =>
  new Uint8Array(await file.slice(from, from + n).arrayBuffer());
const ascii = (b: Uint8Array, at: number, n: number) =>
  String.fromCharCode(...b.subarray(at, at + n));
const u32 = (b: Uint8Array, at: number, little = false) =>
  b.length < at + 4 ? 0 : new DataView(b.buffer, b.byteOffset).getUint32(at, little);

/** Ogg (Vorbis, Opus): titles fill the first pages, which all sit at time zero. */
async function oggSound(file: File, start: number): Promise<number> {
  let at = start;
  for (let i = 0; i < 4096; i++) {
    const h = await bytesAt(file, at, 27 + 255);
    if (h.length < 27 || ascii(h, 0, 4) !== 'OggS') return start;
    const time = [u32(h, 6), u32(h, 10)];
    const none = time.every((v) => v === 0) || time.every((v) => v === 0xffffffff);
    if (!none) return at;
    at += 27 + h[26]! + h.subarray(27, 27 + h[26]!).reduce((n, v) => n + v, 0);
  }
  return start;
}

/** Ogg pages carry a number and checksum that change when the pages before them do: blank those. */
function blankOggPages(b: Uint8Array): void {
  for (let i = b.indexOf(0x4f); i >= 0; i = b.indexOf(0x4f, i + 1))
    if (ascii(b, i, 4) === 'OggS') b.fill(0, i + 14, i + 26);
}

/** WebM: from the first block of sound to the end of the last one. */
async function webmSound(file: File): Promise<[number, number] | null> {
  let at = 0;
  let found: [number, number] | null = null;
  for (let i = 0; i < 20_000 && at < file.size; i++) {
    const h = await bytesAt(file, at, 12);
    const idLen = Math.clz32(h[0] ?? 0) - 23;
    const lead = h[idLen] ?? 0;
    const sizeLen = Math.clz32(lead) - 23;
    if (idLen > 4 || sizeLen > 8 || h.length < idLen + sizeLen) break;
    let size = lead & (0xff >> sizeLen);
    let open = size === 0xff >> sizeLen; // all ones: "until the end"
    for (let k = 1; k < sizeLen; k++) {
      size = size * 256 + h[idLen + k]!;
      open &&= h[idLen + k] === 0xff;
    }
    const id = u32(h, 0);
    const body = at + idLen + sizeLen;
    if (id === 0x18538067) {
      at = body; // the segment that holds everything else: look inside
      continue;
    }
    const next = open ? file.size : Math.min(file.size, body + size);
    if (id === 0x1f43b675) found = [found?.[0] ?? at, next];
    at = next;
  }
  return found;
}

/** Where the sound itself sits in the file, leaving out titles, covers and other notes. */
export async function soundRange(file: File): Promise<[number, number]> {
  let start = 0;
  let end = file.size;
  let head = await bytesAt(file, 0, 16);
  // (Some tools leave an old tag behind the new one.)
  for (let i = 0; i < 8 && ascii(head, 0, 3) === 'ID3'; i++) {
    const size = [6, 7, 8, 9].reduce((n, i) => n * 128 + (head[i]! & 127), 0);
    start += 10 + size + (head[5]! & 0x10 ? 10 : 0);
    head = await bytesAt(file, start, 16);
  }
  if (ascii(head, 0, 4) === 'OggS') return [await oggSound(file, start), end];
  if (u32(head, 0) === 0x1a45dfa3) return (await webmSound(file)) ?? [start, end];
  if (ascii(head, 0, 4) === 'fLaC') {
    let at = start + 4;
    for (let i = 0; i < 128; i++) {
      const h = await bytesAt(file, at, 4);
      if (h.length < 4) break;
      at += 4 + (h[1]! << 16) + (h[2]! << 8) + h[3]!;
      if (h[0]! & 0x80) break;
    }
    start = at;
  } else if (ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 4) === 'WAVE') {
    let at = start + 12;
    for (let i = 0; i < 128 && at < file.size; i++) {
      const h = await bytesAt(file, at, 8);
      const size = u32(h, 4, true);
      if (ascii(h, 0, 4) === 'data') return [at + 8, Math.min(file.size, at + 8 + size)];
      at += 8 + size + (size % 2);
    }
  } else if (ascii(head, 4, 4) === 'ftyp') {
    let at = start;
    let best: [number, number] | null = null;
    for (let i = 0; i < 256 && at < file.size; i++) {
      const h = await bytesAt(file, at, 16);
      let size = u32(h, 0);
      let body = 8;
      if (size === 1) {
        size = u32(h, 8) * 2 ** 32 + u32(h, 12);
        body = 16;
      } else if (size === 0) size = file.size - at;
      if (size < body) break;
      if (ascii(h, 4, 4) === 'mdat' && (!best || size > best[1] - best[0]))
        best = [at + body, Math.min(file.size, at + size)];
      at += size;
    }
    if (best) return best;
  }
  // Notes at the end, in whichever order they were added.
  for (let i = 0; i < 2 && end > start; i++) {
    if (ascii(await bytesAt(file, Math.max(0, end - 128), 3), 0, 3) === 'TAG') end -= 128;
    const ape = await bytesAt(file, Math.max(0, end - 32), 32);
    if (ascii(ape, 0, 8) === 'APETAGEX')
      end -= u32(ape, 12, true) + (u32(ape, 20, true) & 0x80000000 ? 32 : 0);
  }
  return start < end ? [start, end] : [0, file.size];
}

/**
 * Several samples spread over the whole song, plus its exact length. (The end alone is not
 * enough: many songs end in the same digital silence.)
 */
async function fingerprint(file: File): Promise<string | null> {
  try {
    const [start, end] = await soundRange(file);
    const length = end - start;
    if (length < 1024) return null;
    const ogg = ascii(await bytesAt(file, start, 4), 0, 4) === 'OggS';
    const sample = async (at: number, n: number) => {
      if (!ogg) return bytesAt(file, at, n);
      // With a margin, so a page header cut by the edge of the sample is recognised too.
      const from = Math.max(start, at - 32);
      const b = await bytesAt(file, from, at - from + n + 32);
      blankOggPages(b);
      return b.subarray(at - from, at - from + n);
    };
    const parts: Uint8Array<ArrayBuffer>[] = [new TextEncoder().encode(`${length};`)];
    if (length <= SLICE * 5) parts.push(await sample(start, length));
    else
      for (let i = 0; i < 5; i++)
        parts.push(await sample(start + Math.floor(((length - SLICE) * i) / 4), SLICE));
    const bytes = await new Blob(parts).arrayBuffer();
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return `sound:${[...hash.subarray(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
  } catch {
    return null;
  }
}

const COVER_TYPES = /^image\/(jpe?g|png|webp|gif)$/i;

async function readTags(file: File): Promise<Partial<LocalAudioFile>> {
  try {
    const { parseBlob, selectCover } = await import('music-metadata');
    const { common, format } = await parseBlob(file, { duration: false });
    const cover = selectCover(common.picture);
    const type = cover?.format.includes('/') ? cover.format : `image/${cover?.format}`;
    const artists = (common.artists?.length ? common.artists : [common.artist])
      .map((a) => a?.trim())
      .filter((a): a is string => !!a);
    return {
      ...(common.title?.trim() ? { title: common.title.trim() } : {}),
      ...(artists.length ? { artists } : {}),
      ...(common.album?.trim() ? { album: common.album.trim() } : {}),
      ...(format.duration ? { durationMs: format.duration * 1000 } : {}),
      ...(cover && COVER_TYPES.test(type)
        ? { artworkUrl: URL.createObjectURL(new Blob([new Uint8Array(cover.data)], { type })) }
        : {}),
    };
  } catch {
    return {}; // Untagged or unusual files still play, under their file name.
  }
}

export async function describeAudioFile(file: File): Promise<LocalAudioFile> {
  const [key, tags] = await Promise.all([fingerprint(file), readTags(file)]);
  return {
    name: file.name,
    size: file.size,
    url: URL.createObjectURL(file),
    key: key ?? localTrackKey(file),
    ...tags,
  };
}

/** Describe files a few at a time (an album drop shouldn't read everything at once). */
export async function describeAudioFiles(files: readonly File[]): Promise<LocalAudioFile[]> {
  const out: LocalAudioFile[] = new Array(files.length);
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < files.length; i = next++) out[i] = await describeAudioFile(files[i]!);
  };
  await Promise.all(Array.from({ length: Math.min(6, files.length) }, worker));
  return out;
}
