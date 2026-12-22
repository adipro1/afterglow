import type { LyricsVersion } from '@shared/ipc';
import { runtime, usePlayback, createDemoSource } from '@/state/playback';
import { loadPalettes } from '@/design/usePalette';
import { describeAudioFiles } from '@/playback/audio-file';
import { LocalFilePlaybackSource, localTrackKey } from '@/playback/local-file-source';
import { editor, useEditor } from './editor-store';
import { MAX_LYRICS_BYTES, decodeLyrics, parseLyricsFile, toLyricsDocument } from './formats';
import { lyricsLibrary } from './library';
import { recovery } from './recovery';
import { draftToDocument } from './timing';

/**
 * Bringing the user's own files in: lyrics files (attached to a song) and audio files (played by
 * AFTERGLOW itself). Files are read in the renderer from what the user picked or dropped — no
 * disk paths are involved — and lyrics are saved to their app-data folder.
 */

export interface ImportResult {
  ok: boolean;
  message: string;
  warnings: string[];
  /** Song whose earlier lyrics were replaced: the import can be undone. */
  replacedFor?: string;
  /** The user opened something else while this was still being read: say nothing. */
  superseded?: boolean;
}

/** The song lyrics are for. */
interface Target {
  key: string;
  title: string;
}

const LYRIC_EXT = /\.(lrc|elrc|srt|vtt|txt)$/i;
const AUDIO_EXT = /\.(mp3|m4a|aac|flac|wav|ogg|oga|opus|webm)$/i;

export const isLyricsFile = (f: { name: string }) => LYRIC_EXT.test(f.name);
export const isAudioFile = (f: { name: string; type?: string }) =>
  AUDIO_EXT.test(f.name) || (f.type ?? '').startsWith('audio/');

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const fail = (message: string, warnings: string[] = []): ImportResult => ({
  ok: false,
  message,
  warnings,
});
const tooLarge = (name: string) => fail(`"${name}" is too large to be a lyrics file.`);
const current = () => usePlayback.getState().track;

/** Unsaved timing for this song, packaged so new lyrics can keep it as the previous version. */
function unsavedTiming(key: string): LyricsVersion | undefined {
  const r = recovery.get(key);
  if (!r) return undefined;
  return {
    doc: draftToDocument(r.draft),
    draft: r.draft,
    savedAt: Date.now(),
    ...(r.fileName ? { fileName: r.fileName } : {}),
  };
}

export async function importLyricsText(
  fileName: string,
  text: string,
  target: Target | null = current(),
  extraWarnings: string[] = [],
): Promise<ImportResult> {
  if (!target) return fail('Play a song first, then add its lyrics.');
  if (text.length > MAX_LYRICS_BYTES) return tooLarge(fileName);
  const { open, dirty, track } = useEditor.getState();
  if (open && dirty && track?.key === target.key)
    return fail('Save or close your timing first, so it isn’t lost.');

  const parsed = parseLyricsFile(fileName, text, target.key);
  const warnings = [...extraWarnings, ...parsed.warnings];
  const isCurrent = target.key === current()?.key;
  if (parsed.sync === 'none') {
    if (!parsed.untimed.length) return fail(`No lyrics found in "${fileName}".`, warnings);
    if (!isCurrent)
      return fail(`"${fileName}" has no timing. Play “${target.title}” and drop it again.`);
    if (recovery.get(target.key))
      return fail('This song has unsaved timing. Press T to finish or discard it first.');
    editor.openWith({ lines: parsed.untimed }, fileName);
    return {
      ok: true,
      message: `${plural(parsed.untimed.length, 'line')} without timing — tap along to time them.`,
      warnings,
    };
  }

  const doc = toLyricsDocument(parsed, target.key, { provider: 'imported', attribution: fileName });
  const replaces = unsavedTiming(target.key);
  const replaced = !!replaces || !!lyricsLibrary.get(target.key);
  // The editor was showing lyrics that are about to be replaced (and had no changes of its own).
  if (open && track?.key === target.key) editor.close();
  try {
    await lyricsLibrary.save(doc, { fileName, ...(replaces ? { replaces } : {}) });
  } catch {
    return fail(`"${fileName}" couldn’t be saved. Check that the disk isn’t full.`);
  }
  recovery.clear(target.key);
  const sync = parsed.sync === 'word' ? 'word-synced' : 'line-synced';
  return {
    ok: true,
    message: `${plural(doc.lines.length, 'line')}, ${sync}, for “${target.title}”.`,
    warnings,
    ...(replaced ? { replacedFor: target.key } : {}),
  };
}

export async function importLyricsFile(
  file: File,
  target: Target | null = current(),
): Promise<ImportResult> {
  if (file.size > MAX_LYRICS_BYTES) return tooLarge(file.name);
  try {
    const { text, warnings } = decodeLyrics(new Uint8Array(await file.arrayBuffer()));
    return await importLyricsText(file.name, text, target, warnings);
  } catch {
    return fail(`"${file.name}" couldn’t be read.`);
  }
}

/** Counts requests to change what plays: only the newest may win. */
let request = 0;

/** Play the user's own audio files (in the order given). */
export async function openAudioFiles(
  files: readonly File[],
  onSkipped: (name: string) => void = () => undefined,
): Promise<ImportResult & { tracks: (Target & { fileName: string })[] }> {
  const audio = files.filter(isAudioFile);
  if (!audio.length) return { ...fail('No audio files there.'), tracks: [] };
  const mine = ++request;
  const described = await describeAudioFiles(audio);
  const tracks = described.map((f) => ({
    key: f.key!,
    title: f.title ?? baseName(f.name),
    fileName: f.name,
  }));
  const skipped: string[] = [];
  let live = false;
  const src = new LocalFilePlaybackSource(described, {
    onSkipped: (name) => (live ? onSkipped(name) : skipped.push(name)),
  });
  try {
    await src.ready;
  } catch (err) {
    src.dispose();
    return { ...fail((err as Error).message), tracks: [] };
  }
  // The song's colours are known before it appears.
  await loadPalettes(described);
  if (mine !== request) {
    src.dispose();
    return { ok: true, message: '', warnings: [], tracks, superseded: true };
  }
  live = true;
  // Lyrics saved before songs had fingerprints were filed under name + size.
  await Promise.all(
    described.map((f) => lyricsLibrary.adopt(localTrackKey(f), f.key!).catch(() => undefined)),
  );
  if (useEditor.getState().open) editor.close(); // unsaved timing is kept for next time
  runtime.setSource(src);
  src.play();
  const track = src.track!;
  return {
    ok: true,
    message: lyricsLibrary.get(track.key)
      ? `Playing “${track.title}” with your saved lyrics.`
      : `Playing “${track.title}”. Add its lyrics: drop an .lrc file or press L.`,
    warnings: skipped.map((n) => `"${n}" can't be played.`),
    tracks,
  };
}

export function backToDemo(): void {
  request++;
  if (runtime.source.kind === 'demo') return;
  if (useEditor.getState().open) editor.close();
  runtime.setSource(createDemoSource());
}

const baseName = (name: string) => name.replace(/\.[a-z0-9]{1,5}$/i, '');
/** "01 - Artist – Title.lrc" and "Artist - Title.mp3" should find each other. */
const matchKey = (name: string) =>
  baseName(name)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/^\d{1,3}[\s._-]+/, '')
    .replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * Files dropped on the window. Audio plays; lyrics attach to the audio file with the same name,
 * or — for a single lyrics file on its own — to the song that's playing.
 */
export async function importDropped(
  files: readonly File[],
  onSkipped?: (name: string) => void,
): Promise<ImportResult[]> {
  const audio = files.filter(isAudioFile);
  const lyric = files.filter((f) => isLyricsFile(f) && !isAudioFile(f));
  if (!audio.length && !lyric.length)
    return [fail('Drop an audio file, or a lyrics file (.lrc, .srt or .txt).')];
  if (!audio.length) {
    if (lyric.length === 1) return [await importLyricsFile(lyric[0]!)];
    return [fail('Drop one lyrics file at a time, or drop them together with their songs.')];
  }

  const opened = await openAudioFiles(audio, onSkipped);
  // The lyrics were meant for that audio: never attach them to whatever else is playing.
  if (!opened.ok) return [opened];
  if (!lyric.length) return [opened];

  const single = audio.length === 1 && lyric.length === 1;
  const results: ImportResult[] = [];
  const unmatched: string[] = [];
  for (const f of lyric) {
    const target = single
      ? opened.tracks[0]
      : opened.tracks.find((t) => matchKey(t.fileName) === matchKey(f.name));
    if (target) results.push(await importLyricsFile(f, target));
    else unmatched.push(f.name);
  }
  const failed = results.filter((r) => !r.ok);
  const done = results.filter((r) => r.ok);
  const warnings = [
    ...opened.warnings,
    ...done.flatMap((r) => r.warnings),
    ...failed.map((r) => r.message),
    ...(unmatched.length
      ? [`No song with the same name for ${unmatched.map((n) => `"${n}"`).join(', ')}.`]
      : []),
  ];
  const now = current();
  return [
    {
      ok: true,
      message: single
        ? (done[0]?.message ?? `Playing “${now?.title}”, without lyrics.`)
        : `Playing “${now?.title}”. Lyrics added to ${plural(done.length, 'song')}.`,
      warnings,
      ...(opened.superseded ? { superseded: true } : {}),
      ...(single && done[0]?.replacedFor ? { replacedFor: done[0].replacedFor } : {}),
    },
  ];
}
