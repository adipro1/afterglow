import { DraftSchema, type Draft } from '@shared/lyrics';

/**
 * Unsaved timing work, written down as it happens. Closing the window, opening another song or a
 * crash never loses taps: the next time the editor opens on that song it picks them up again.
 * Lives in this app's own local storage, one entry per song, until saved or discarded.
 */

export interface Recovered {
  draft: Draft;
  fileName: string | null;
}

const PREFIX = 'afterglow.timing.';
const DELAY_MS = 500;
let pending: { key: string; value: Recovered } | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

function write() {
  if (timer) clearTimeout(timer);
  timer = null;
  if (!pending) return;
  try {
    localStorage.setItem(PREFIX + pending.key, JSON.stringify(pending.value));
  } catch {
    console.warn('[timing] could not keep a recovery copy');
  }
  pending = null;
}

if (typeof window !== 'undefined') window.addEventListener('pagehide', write);

export const recovery = {
  /** Remember the latest state (written shortly after, and always before the window closes). */
  keep(value: Recovered): void {
    if (pending && pending.key !== value.draft.trackKey) write();
    pending = { key: value.draft.trackKey, value };
    timer ??= setTimeout(write, DELAY_MS);
  },

  flush: write,

  get(trackKey: string): Recovered | null {
    write();
    try {
      const raw = JSON.parse(localStorage.getItem(PREFIX + trackKey) ?? 'null') as {
        draft?: unknown;
        fileName?: unknown;
      } | null;
      const draft = DraftSchema.safeParse(raw?.draft);
      if (!draft.success || draft.data.trackKey !== trackKey) return null;
      return {
        draft: draft.data,
        fileName: typeof raw?.fileName === 'string' ? raw.fileName : null,
      };
    } catch {
      return null;
    }
  },

  clear(trackKey: string): void {
    if (pending?.key === trackKey) pending = null;
    try {
      localStorage.removeItem(PREFIX + trackKey);
    } catch {
      /* nothing stored */
    }
  },
};
