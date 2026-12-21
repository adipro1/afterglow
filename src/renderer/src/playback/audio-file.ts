import { localTrackKey, type LocalAudioFile } from './local-file-source';

/**
 * What a user's audio file says about itself: title, artist, album, embedded cover, and a
 * fingerprint of the sound that stays the same when the file is renamed or its tags are edited,
 * so its lyrics stay attached. Everything is read in this window; nothing is sent anywhere.
 */

/** Tags live at the start of a file (and in the last 128 bytes of old MP3s): hash between them. */
const TAIL_BYTES = 256 * 1024;
const ID3V1_BYTES = 128;

async function fingerprint(file: File): Promise<string | null> {
  try {
    const end = Math.max(0, file.size - ID3V1_BYTES);
    const bytes = await file.slice(Math.max(0, end - TAIL_BYTES), end).arrayBuffer();
    if (bytes.byteLength < 1024) return null;
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return `audio:${[...hash.subarray(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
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
