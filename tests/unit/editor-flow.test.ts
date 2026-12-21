import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredLyrics } from '@shared/ipc';

/**
 * The whole path of the user's own lyrics — import, edit, close, reopen, save, undo — against a
 * stand-in for the app's window and disk. These are the places where work could be lost.
 */
const store = new Map<string, string>();
const disk = { fail: false, saved: [] as StoredLyrics[] };
vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>;
  g['requestAnimationFrame'] = () => 0;
  g['cancelAnimationFrame'] = () => undefined;
});
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
vi.stubGlobal('window', {
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  afterglow: {
    lyrics: {
      list: async () => [],
      save: async (e: StoredLyrics) => {
        if (disk.fail) throw new Error('disk full');
        disk.saved.push(e);
      },
      remove: async () => undefined,
    },
  },
});

const { editor, useEditor } = await import('@/lyrics/editor-store');
const { importLyricsText, importLyricsFile, importDropped } = await import('@/lyrics/importer');
const { lyricsLibrary } = await import('@/lyrics/library');
const { recovery } = await import('@/lyrics/recovery');
const { runtime, usePlayback } = await import('@/state/playback');
const { isControllable } = await import('@/playback/types');

const key = () => usePlayback.getState().track!.key;
const texts = () => useEditor.getState().draft!.lines.map((l) => l.text);
const LINES = ['one line', 'two lines', 'three lines', 'four lines'];

beforeEach(async () => {
  if (useEditor.getState().open) editor.close({ discard: true });
  disk.fail = false;
  await lyricsLibrary.remove(key());
  store.clear();
});

describe('timing never loses work', () => {
  it('opening again while open changes nothing', () => {
    editor.openWith({ lines: LINES });
    editor.tap(1000);
    expect(editor.openForCurrent()).toBe('already-open');
    expect(texts()).toEqual(LINES);
  });

  it('a half-timed song keeps its untimed lines through save and reopen', async () => {
    editor.openWith({ lines: LINES }, 'song.txt');
    editor.tap(1000);
    editor.tap(3000);
    expect(await editor.save()).toBe(true);
    editor.close();
    expect(usePlayback.getState().lyrics!.lines).toHaveLength(2);
    expect(editor.openForCurrent()).toBe('opened');
    expect(texts()).toEqual(LINES);
    expect(useEditor.getState().cursor.line).toBe(2);
    expect(useEditor.getState().dirty).toBe(false);
  });

  it('closing without saving can be picked up again; discarding cannot', () => {
    editor.openWith({ lines: LINES });
    editor.tap(1000);
    editor.close();
    expect(editor.openForCurrent()).toBe('recovered');
    expect(useEditor.getState().draft!.lines[0]!.startMs).toBe(1000);
    editor.close({ discard: true });
    expect(editor.openForCurrent()).toBe('opened');
  });

  it('undo puts the cursor back, so the next tap times the right line', () => {
    editor.openWith({ lines: LINES });
    editor.tap(1000);
    editor.tap(2000);
    editor.undo();
    editor.tap(2500);
    expect(useEditor.getState().draft!.lines.map((l) => l.startMs)).toEqual([
      1000,
      2500,
      null,
      null,
    ]);
  });

  it('Backspace at the very start takes nothing back', () => {
    editor.openWith({ lines: LINES });
    editor.tap(1000);
    editor.move(-1);
    editor.back();
    expect(useEditor.getState().draft!.lines[0]!.startMs).toBe(1000);
  });

  it('ignores taps while another song plays', () => {
    editor.openWith({ lines: LINES });
    const src = runtime.source;
    if (!isControllable(src)) throw new Error('demo should be controllable');
    const before = key();
    src.next!();
    expect(key()).not.toBe(before);
    editor.tap(1000);
    expect(useEditor.getState().draft!.lines[0]!.startMs).toBeNull();
    src.previous!();
    if (key() !== before) src.previous!();
  });

  it('a failed save rejects and stays unsaved', async () => {
    editor.openWith({ lines: LINES });
    editor.tap(1000);
    disk.fail = true;
    await expect(editor.save()).rejects.toThrow();
    expect(useEditor.getState().dirty).toBe(true);
    expect(lyricsLibrary.get(key())).toBeUndefined();
    expect(recovery.get(key())).not.toBeNull();
  });
});

describe('importing', () => {
  it('replacing lyrics can be undone, unsaved timing included', async () => {
    editor.openWith({ lines: LINES });
    editor.tap(1000);
    editor.close();
    const r = await importLyricsText('new.lrc', '[00:01.00]new words');
    expect(r).toMatchObject({ ok: true, replacedFor: key() });
    await lyricsLibrary.restorePrevious(key());
    editor.openForCurrent();
    expect(texts()).toEqual(LINES);
  });

  it('refuses while there is unsaved timing on screen', async () => {
    editor.openWith({ lines: LINES });
    editor.tap(1000);
    const r = await importLyricsText('new.lrc', '[00:01.00]new words');
    expect(r.ok).toBe(false);
    expect(texts()).toEqual(LINES);
  });

  it('reports a disk failure instead of pretending', async () => {
    disk.fail = true;
    const r = await importLyricsText('new.lrc', '[00:01.00]new words');
    expect(r.ok).toBe(false);
    expect(usePlayback.getState().lyricsOrigin).toBe('demo');
  });

  it('several lyric files without songs attach to nothing', async () => {
    const f = (n: string) => new File(['[00:01.00]x'], n);
    const [r] = await importDropped([f('a.lrc'), f('b.lrc')]);
    expect(r!.ok).toBe(false);
    expect(lyricsLibrary.get(key())).toBeUndefined();
  });

  it('refuses huge files', async () => {
    const r = await importLyricsFile(new File([new Uint8Array(3_000_000)], 'x.lrc'));
    expect(r.ok).toBe(false);
  });
});
