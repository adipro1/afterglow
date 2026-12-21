import type { TrackRef } from '@shared/lyrics';
import type { ControllablePlaybackSource, PlaybackSnapshot, Unsubscribe } from './types';

/** The parts of an <audio> element this source uses (so tests can pass a fake). */
export interface MediaLike {
  src: string;
  currentTime: number;
  readonly duration: number;
  readonly paused: boolean;
  play(): Promise<void> | void;
  pause(): void;
  addEventListener(type: string, fn: () => void): void;
  removeEventListener(type: string, fn: () => void): void;
  removeAttribute?(name: string): void;
  load?(): void;
}

export interface LocalAudioFile {
  name: string;
  size: number;
  /** A blob: URL for the file's bytes (the renderer never sees a disk path). */
  url: string;
  /** Identity that survives renaming (see `audio-file.ts`). Defaults to name + size. */
  key?: string;
  /** From the file's own tags, when it has them. */
  title?: string;
  artists?: string[];
  album?: string;
  durationMs?: number;
  /** A blob: URL for the embedded cover. */
  artworkUrl?: string;
}

export interface LocalFileOptions {
  createMedia?: () => MediaLike;
  revoke?: (url: string) => void;
  reportIntervalMs?: number;
  now?: () => number;
  /** A file in the queue couldn't be played and was skipped. */
  onSkipped?: (name: string) => void;
}

/** Small, stable hash for track keys (FNV-1a). */
function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** The key used when a file can't be fingerprinted (and by versions before 0.2). */
export const localTrackKey = (f: { name: string; size: number }) =>
  `local:${fnv(`${f.name}|${f.size}`)}`;

/** "Artist - Title.mp3" → { title, artists }. Anything else → the file name as the title. */
export function trackFromFile(file: Omit<LocalAudioFile, 'url'>, durationMs: number): TrackRef {
  const base = file.name
    .replace(/\.[a-z0-9]{1,5}$/i, '')
    .replace(/_/g, ' ')
    .trim();
  const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(base);
  return {
    key: file.key ?? localTrackKey(file),
    title: file.title ?? ((m ? m[2]! : base) || 'Untitled'),
    artists: file.artists ?? (m ? [m[1]!] : ['Unknown artist']),
    ...(file.album ? { album: file.album } : {}),
    ...(file.artworkUrl ? { artworkUrl: file.artworkUrl } : {}),
    durationMs: Math.max(1, Math.round(durationMs)),
  };
}

/**
 * Plays audio files the user opened (or dropped) — so imported lyrics can be checked and timed
 * against the real song. Reports like any other source; the clock smooths the reports.
 */
export class LocalFilePlaybackSource implements ControllablePlaybackSource {
  readonly kind = 'local-file' as const;
  stayOnTrack = false;
  /** Resolves once the first file is ready to play (rejects if it can't be decoded). */
  readonly ready: Promise<void>;
  private readonly media: MediaLike;
  private readonly listeners = new Set<(s: PlaybackSnapshot) => void>();
  private readonly tracks: (TrackRef | null)[];
  private index = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly interval: number;
  private readonly now: () => number;
  private readonly revoke: (url: string) => void;
  private readonly off: (() => void)[] = [];
  private resolveReady!: () => void;
  private rejectReady!: (e: Error) => void;
  private settled = false;
  private readonly broken = new Set<number>();
  /** Should be playing (kept separately: a failed file reports itself as paused). */
  private wantPlay = false;
  /** Looking for the length of a file that doesn't state it, by jumping to its end. */
  private probing = false;
  private readonly onSkipped: (name: string) => void;

  constructor(
    private readonly files: readonly LocalAudioFile[],
    opts: LocalFileOptions = {},
  ) {
    if (!files.length) throw new Error('LocalFilePlaybackSource needs at least one file');
    this.media = (opts.createMedia ?? (() => new Audio() as MediaLike))();
    this.revoke = opts.revoke ?? ((url) => URL.revokeObjectURL(url));
    this.interval = opts.reportIntervalMs ?? 250;
    this.now = opts.now ?? (() => performance.now());
    this.onSkipped = opts.onSkipped ?? (() => undefined);
    this.tracks = files.map(() => null);
    this.ready = new Promise((res, rej) => {
      this.resolveReady = res;
      this.rejectReady = rej;
    });
    // Don't leave an unobserved rejection lying around if nobody awaits `ready`.
    this.ready.catch(() => undefined);

    const on = (type: string, fn: () => void) => {
      this.media.addEventListener(type, fn);
      this.off.push(() => this.media.removeEventListener(type, fn));
    };
    on('loadedmetadata', () => {
      const d = this.media.duration;
      const known = Number.isFinite(d) && d > 0 ? d * 1000 : this.files[this.index]!.durationMs;
      if (known) this.opened(known);
      else {
        // Recordings often don't store their length: the player finds it by going to the end.
        this.probing = true;
        this.media.currentTime = 1e7;
      }
    });
    on('durationchange', () => {
      const d = this.media.duration;
      if (!Number.isFinite(d) || d <= 0) return;
      if (this.probing) this.probed(d * 1000);
    });
    on('error', () => this.failed());
    on('play', () => this.publish(true));
    on('pause', () => this.publish(true));
    on('seeked', () => {
      if (this.probing) this.probed(this.media.currentTime * 1000);
      else this.publish(true);
    });
    on('ended', () => {
      if (this.probing) return;
      const next = this.stayOnTrack ? -1 : this.nextPlayable(this.index + 1, 1, false);
      if (next >= 0) {
        this.load(next);
        this.play();
      } else {
        this.wantPlay = false;
        this.publish(true);
      }
    });
    this.load(0);
  }

  get track(): TrackRef | null {
    return this.tracks[this.index] ?? null;
  }

  subscribe(cb: (s: PlaybackSnapshot) => void): Unsubscribe {
    this.listeners.add(cb);
    if (this.track) cb(this.snapshot(true));
    if (!this.timer) this.timer = setInterval(() => this.publish(false), this.interval);
    return () => {
      this.listeners.delete(cb);
      if (!this.listeners.size) this.stopTimer();
    };
  }

  play(): void {
    this.wantPlay = true;
    if (this.probing || this.broken.has(this.index)) return;
    void Promise.resolve(this.media.play()).catch(() => undefined);
  }

  pause(): void {
    this.wantPlay = false;
    this.media.pause();
  }

  seek(ms: number): void {
    if (this.probing) return; // its length is still being found, by seeking
    const max = this.track?.durationMs ?? 0;
    this.media.currentTime = Math.max(0, Math.min(ms, max)) / 1000;
    this.publish(true);
  }

  next(): void {
    const i = this.nextPlayable(this.index + 1, 1, true);
    if (i >= 0 && i !== this.index) this.select(i);
  }

  previous(): void {
    const i = this.nextPlayable(this.index - 1, -1, true);
    if (this.media.currentTime > 3 || i < 0 || i === this.index) this.seek(0);
    else this.select(i);
  }

  select(index: number): void {
    const resume = this.wantPlay;
    this.load(Math.max(0, Math.min(index, this.files.length - 1)));
    if (resume) this.play();
  }

  dispose(): void {
    this.stopTimer();
    this.listeners.clear();
    this.media.pause();
    for (const off of this.off) off();
    this.media.removeAttribute?.('src');
    this.media.load?.();
    for (const f of this.files) {
      this.revoke(f.url);
      if (f.artworkUrl) this.revoke(f.artworkUrl);
    }
  }

  /** The file is open and its length known: it can be shown and played. */
  private opened(durationMs: number) {
    this.tracks[this.index] = trackFromFile(this.files[this.index]!, durationMs);
    if (!this.settled) {
      this.settled = true;
      this.resolveReady();
    }
    this.publish(true);
  }

  private probed(durationMs: number) {
    this.probing = false;
    this.media.currentTime = 0;
    this.opened(durationMs);
    if (this.wantPlay) this.play();
  }

  /** This file can't be played: move on to one that can, or stop honestly. */
  private failed() {
    if (this.broken.has(this.index)) return;
    this.broken.add(this.index);
    this.probing = false;
    const name = this.files[this.index]!.name;
    // While playing, the end of the queue is the end: a broken last file doesn't start it over.
    const next = this.nextPlayable(this.index + 1, 1, !this.settled);
    if (next >= 0) {
      this.onSkipped(name);
      this.load(next);
      if (this.wantPlay) this.play();
      return;
    }
    this.wantPlay = false;
    if (!this.settled) {
      this.settled = true;
      this.rejectReady(new Error(`"${name}" can't be played.`));
      return;
    }
    this.onSkipped(name);
    // Stay, paused, on the last song that does work.
    const back = this.nextPlayable(this.index - 1, -1, false);
    if (back >= 0) this.load(back);
  }

  /** The next file (in direction `dir`) that isn't known to be broken, or -1. */
  private nextPlayable(from: number, dir: 1 | -1, wrap: boolean): number {
    const n = this.files.length;
    for (let k = 0; k < n; k++) {
      const raw = from + k * dir;
      if (!wrap && (raw < 0 || raw >= n)) return -1;
      const i = ((raw % n) + n) % n;
      if (!this.broken.has(i)) return i;
    }
    return -1;
  }

  private load(index: number) {
    this.index = index;
    this.probing = false;
    this.media.src = this.files[index]!.url;
    this.media.load?.();
  }

  private snapshot(exact: boolean): PlaybackSnapshot {
    return {
      track: this.track,
      isPlaying: !this.media.paused,
      positionMs: this.media.currentTime * 1000,
      sampledAt: this.now(),
      exact,
    };
  }

  private publish(exact: boolean) {
    if (!this.track || this.probing) return;
    const s = this.snapshot(exact);
    for (const l of this.listeners) l(s);
  }

  private stopTimer() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
