import type { Draft, LyricsDocument } from '@shared/lyrics';
import type { LyricsVersion, StoredLyrics } from '@shared/ipc';

/**
 * The user's own lyrics, mirrored in memory so looking them up is instant (a song change must
 * know its lyrics in the same moment). Persisted by the main process in the app-data folder.
 * Outside Electron (plain browser preview) it simply lives in memory.
 *
 * Writes go to disk first: if that fails the promise rejects and nothing changes here, so the app
 * never looks saved when it isn't.
 */

const entries = new Map<string, StoredLyrics>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
const bridge = () => (typeof window === 'undefined' ? undefined : window.afterglow);

/** An entry without its own history (one step back is kept, never a chain). */
function version({ doc, savedAt, fileName, draft }: StoredLyrics): LyricsVersion {
  return { doc, savedAt, ...(fileName ? { fileName } : {}), ...(draft ? { draft } : {}) };
}

async function put(entry: StoredLyrics): Promise<void> {
  await bridge()?.lyrics.save(entry);
  entries.set(entry.doc.trackKey, entry);
  notify();
}

export interface SaveOptions {
  fileName?: string;
  draft?: Draft;
  /** Unsaved timing these lyrics replace, kept as the previous version. */
  replaces?: LyricsVersion;
}

export const lyricsLibrary = {
  async load(): Promise<void> {
    const b = bridge();
    if (!b) return;
    try {
      for (const e of await b.lyrics.list()) entries.set(e.doc.trackKey, e);
    } catch (err) {
      console.warn('[lyrics] could not load saved lyrics', err);
    }
    notify();
  },

  get(trackKey: string): StoredLyrics | undefined {
    return entries.get(trackKey);
  },

  /**
   * Save lyrics for a song. Whatever they replace is kept as `previous`; re-saving timing work
   * in progress keeps the version from before that work started instead.
   */
  async save(doc: LyricsDocument, { fileName, draft, replaces }: SaveOptions = {}): Promise<void> {
    const old = entries.get(doc.trackKey);
    const previous =
      replaces ?? (old && draft && old.draft ? old.previous : old ? version(old) : undefined);
    await put({
      doc,
      savedAt: Date.now(),
      ...(fileName ? { fileName } : {}),
      ...(draft ? { draft } : {}),
      ...(previous ? { previous } : {}),
    });
  },

  /** Go back to the version before the last import (and keep the current one to return to). */
  async restorePrevious(trackKey: string): Promise<boolean> {
    const cur = entries.get(trackKey);
    if (!cur?.previous) return false;
    await put({ ...cur.previous, previous: version(cur) });
    return true;
  },

  /** A song is now known by a better key: bring its lyrics along (the old entry is left alone). */
  async adopt(oldKey: string, newKey: string): Promise<void> {
    const old = entries.get(oldKey);
    if (!old || entries.has(newKey)) return;
    const rekey = (v: LyricsVersion): LyricsVersion => ({
      ...v,
      doc: { ...v.doc, trackKey: newKey },
      ...(v.draft ? { draft: { ...v.draft, trackKey: newKey } } : {}),
    });
    await put({
      ...rekey(version(old)),
      ...(old.previous ? { previous: rekey(old.previous) } : {}),
    });
  },

  /** Put an entry back exactly as it was (undoing a removal). */
  restore: put,

  async remove(trackKey: string): Promise<StoredLyrics | undefined> {
    const old = entries.get(trackKey);
    await bridge()?.lyrics.remove(trackKey);
    entries.delete(trackKey);
    notify();
    return old;
  },

  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
};
