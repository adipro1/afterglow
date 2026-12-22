import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InterpretationPlan, SectionPlan } from '@shared/interpretation';
import type { StoredLyrics } from '@shared/ipc';
import { ambient, enter, sectionLift, setReducedMotion, shake, springs } from '@/engine';
import { ticker } from '@/engine/ticker';
import { LyricsLibrary } from '../../src/main/lyrics-library';
import { SettingsStore } from '../../src/main/settings-store';

vi.mock('electron', () => ({ app: { getPath: () => tmpdir() } }));

const folder = () => mkdtempSync(join(tmpdir(), 'afterglow-unit-'));

describe('ticker', () => {
  it('keeps drawing when one callback fails, and reports it once', () => {
    let frame: ((t: number) => void) | null = null;
    vi.stubGlobal('requestAnimationFrame', (f: (t: number) => void) => {
      frame = f;
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const report = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let drawn = 0;
    const offBad = ticker.add(() => {
      throw new Error('broken scene');
    });
    const offGood = ticker.add(() => drawn++);
    for (let i = 1; i <= 3; i++) frame!(i * 16);
    offBad();
    offGood();
    expect(drawn).toBe(3);
    expect(report).toHaveBeenCalledTimes(1);
    report.mockRestore();
    vi.unstubAllGlobals();
  });
});

describe('reduced motion', () => {
  afterEach(() => setReducedMotion(false));
  it('puts things in place instead of moving them', () => {
    setReducedMotion(true);
    expect(enter(999, 1000, springs.glide)).toBe(0);
    expect(enter(1000, 1000, springs.glide)).toBe(1);
    expect(shake(50, { amp: 1, rot: 1 })).toEqual({ x: 0, rot: 0 });
    expect(ambient.now()).toBe(0);
  });
});

describe('sectionLift', () => {
  const section = (startMs: number, energy: number) => ({ startMs, energy }) as SectionPlan;
  const plan = (...sections: SectionPlan[]) => ({ sections }) as unknown as InterpretationPlan;

  it('rises into the louder part and comes back, without jumps', () => {
    const p = plan(section(0, 0.2), section(20_000, 0.9), section(40_000, 0.2));
    expect(sectionLift(p, 10_000)).toBeCloseTo(0, 5);
    expect(sectionLift(p, 35_000)).toBeCloseTo(1, 2);
    expect(sectionLift(p, 60_000)).toBeCloseTo(0, 2);
    for (let t = 0; t < 60_000; t += 16)
      expect(Math.abs(sectionLift(p, t + 16) - sectionLift(p, t))).toBeLessThan(0.05);
  });

  it('holds still for songs without dynamics or analysis', () => {
    expect(sectionLift(null, 5000)).toBe(0);
    expect(sectionLift(plan(section(0, 0.5), section(9000, 0.51)), 20_000)).toBe(0.5);
  });
});

describe('saved lyrics', () => {
  const entry = (trackKey: string, text: string) =>
    ({
      doc: {
        trackKey,
        sync: 'line',
        source: 'user',
        lines: [{ id: 'l0', startMs: 0, endMs: 1000, text }],
      },
      fileName: 'mine.lrc',
      savedAt: 1,
    }) as unknown as StoredLyrics;

  it('keeps the last of several quick saves, whole', async () => {
    const dir = folder();
    const lib = new LyricsLibrary(dir);
    await Promise.all(['one', 'two', 'three'].map((x) => lib.save(entry('song', x))));
    const saved = readdirSync(join(dir, 'lyrics'));
    expect(saved).toHaveLength(1);
    const kept = JSON.parse(readFileSync(join(dir, 'lyrics', saved[0]!), 'utf8')) as StoredLyrics;
    expect(kept.doc.lines[0]!.text).toBe('three');
    await lib.remove('song');
    expect(readdirSync(join(dir, 'lyrics'))).toHaveLength(0);
  });

  it('never lets a song key choose the file, and skips damaged files', async () => {
    const dir = folder();
    const lib = new LyricsLibrary(dir);
    await lib.save(entry('../../outside', 'x'));
    expect(readdirSync(join(dir, 'lyrics'))[0]).toMatch(/^[0-9a-f]{32}\.json$/);
    writeFileSync(join(dir, 'lyrics', 'broken.json'), '{ "doc": ');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(lib.list()).resolves.toBeInstanceOf(Array);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('settings', () => {
  it('are on disk after a flush, and damaged settings fall back to defaults', async () => {
    const dir = folder();
    const window = { x: 5, y: 6, width: 1200, height: 800, maximized: false };
    const store = new SettingsStore(dir);
    store.update({ window });
    await store.flush();
    expect(new SettingsStore(dir).get().window).toEqual(window);
    writeFileSync(join(dir, 'settings.json'), 'not json');
    expect(new SettingsStore(dir).get()).toEqual({ version: 1 });
  });
});
