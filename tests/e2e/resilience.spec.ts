import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { freezeAt, launch, selectScene, shots } from './launch';

/*
 * Awkward input and awkward use: lyrics that change under a playing scene, very long lines,
 * scripts without spaces or written right to left, keyboard only, reduced motion, restarts.
 * All lyrics here are original.
 */

const LONG =
  'This is a very long line that simply keeps on going because some singers never stop to breathe before the end';
const HARD = [
  `[00:02.00]${LONG}`,
  '[00:08.00]夜の街で、君をずっと待っている。帰らないで、朝が来るまでここにいて',
  '[00:14.00]لا تذهب الآن، ابق معي حتى يأتي الصباح',
  '[00:20.00]Averyveryverylongwordwithoutanyspacesinsideitthatcannotpossiblyfitononelineofanyscene',
  '[00:26.00]Hey',
  `[00:30.00]${LONG}`,
  '[00:38.00]Hey',
].join('\n');

const scenes = [
  ['messages', 'thread'],
  ['messages', 'lockscreen'],
  ['messages', 'drift'],
  ['prelude', 'window'],
] as const;

let app: ElectronApplication;
let page: Page;
let errors: string[] = [];

const watch = (p: Page) => {
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
};
const importLyrics = (text: string) =>
  page.evaluate((t) => window.__afterglowTest!.importLyrics('mine.lrc', t), text);

test.describe('Difficult lyrics', () => {
  test.beforeAll(async () => {
    ({ app, page } = await launch());
    watch(page);
  });
  test.afterAll(async () => app?.close());
  test.beforeEach(() => {
    errors = [];
  });

  for (const [scene, variation] of scenes) {
    test(`${scene}/${variation} survives lyrics becoming shorter while playing`, async () => {
      await importLyrics(HARD);
      await selectScene(page, scene, variation);
      await freezeAt(page, 40_000);
      await importLyrics('[00:20.00]Only one line now');
      await page.waitForTimeout(400);
      await importLyrics(HARD);
      await page.waitForTimeout(400);
      expect(errors).toEqual([]);
      await expect(page.getByTestId('stage')).toHaveAttribute('data-scene', scene);
    });

    test(`${scene}/${variation} keeps every line inside the window`, async () => {
      await importLyrics(HARD);
      await selectScene(page, scene, variation);
      // Each moment is near the end of a line, so all of it is on screen.
      for (const ms of [7000, 13_000, 18_500, 24_500, 36_500]) {
        await freezeAt(page, ms, 500);
        await page.screenshot({ path: join(shots, `hard-${variation}-${ms}.png`) });
        const outside = await page.evaluate(() => {
          const layer = document.querySelector('.scene-layer[data-phase="live"]')!;
          const texts = layer.querySelectorAll<HTMLElement>(
            '.bubble__text, .lock-card__text, [data-current="1"] .pl__text',
          );
          return [...texts]
            .filter((el) => el.checkVisibility({ opacityProperty: true }))
            .map((el) => el.getBoundingClientRect())
            .filter((r) => r.width > 0 && (r.left < 0 || r.right > window.innerWidth))
            .map((r) => [Math.round(r.left), Math.round(r.right)]);
        });
        expect(outside, `at ${ms} ms`).toEqual([]);
      }
      expect(errors).toEqual([]);
    });
  }

  test('a long line being typed scrolls in its field instead of widening the window', async () => {
    await importLyrics(HARD);
    await selectScene(page, 'messages', 'thread');
    await freezeAt(page, 30_000);
    const width = () =>
      page.getByTestId('messages-thread').evaluate((el) => (el as HTMLElement).offsetWidth);
    const before = await width();
    await freezeAt(page, 35_500);
    expect(await width()).toBe(before);
  });
});

test.describe('Keyboard only', () => {
  test.beforeAll(async () => {
    ({ app, page } = await launch());
  });
  test.afterAll(async () => app?.close());

  test('? lists the shortcuts and gives the focus back', async () => {
    await page.keyboard.press('Shift+?');
    await expect(page.getByTestId('shortcuts')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Close' }).last()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('shortcuts')).toHaveCount(0);
  });

  test('Tab never reaches a closed panel, and every stop is visible and named', async () => {
    const stops: string[] = [];
    for (let i = 0; i < 24; i++) {
      await page.keyboard.press('Tab');
      const stop = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el || el === document.body) return null;
        const r = el.getBoundingClientRect();
        return {
          name: el.getAttribute('aria-label') ?? el.textContent?.trim() ?? '',
          visible: el.checkVisibility() && r.width > 0 && r.left < window.innerWidth,
          closed: !!el.closest('[inert]'),
        };
      });
      if (!stop) continue;
      expect(stop.name).not.toBe('');
      expect(stop.visible, stop.name).toBe(true);
      expect(stop.closed, stop.name).toBe(false);
      stops.push(stop.name);
    }
    expect(new Set(stops).size).toBeGreaterThan(5);
  });

  test('the stage stays clear of an open panel', async () => {
    await selectScene(page, 'messages', 'thread');
    await freezeAt(page, 21_000);
    await page.keyboard.press('l');
    await page.waitForTimeout(1200);
    const [stage, panel] = await page.evaluate(() => [
      document.querySelector('[data-testid="messages-thread"]')!.getBoundingClientRect().right,
      document.querySelector('[data-testid="lyrics-panel"]')!.getBoundingClientRect().left,
    ]);
    expect(stage!).toBeLessThanOrEqual(panel! + 1);
    await page.keyboard.press('Escape');
  });
});

test.describe('Reduced motion', () => {
  test.beforeAll(async () => {
    ({ app, page } = await launch());
    await page.emulateMedia({ reducedMotion: 'reduce' });
  });
  test.afterAll(async () => app?.close());

  test('lines are simply there: no travel, no drifting camera', async () => {
    for (const [scene, variation] of scenes) {
      await selectScene(page, scene, variation);
      await freezeAt(page, 21_000);
      const poses = () =>
        page.evaluate(() =>
          [...document.querySelectorAll('.scene-layer[data-phase="live"] *')].map(
            (el) => (el as HTMLElement).style?.transform ?? '',
          ),
        );
      // The clock is held but ambient motion would still run if it were not switched off.
      const a = await poses();
      await page.waitForTimeout(700);
      expect(await poses(), `${scene}/${variation}`).toEqual(a);
    }
  });
});

test('imported lyrics are still there after a restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'afterglow-e2e-'));
  ({ app, page } = await launch(undefined, dir));
  const r = await importLyrics('[00:05.00]Kept on this computer\n[00:09.00]And found again');
  expect(r.ok).toBe(true);
  await app.close();
  ({ app, page } = await launch(undefined, dir));
  await expect
    .poll(() => page.evaluate(() => window.__afterglowTest!.lyrics()))
    .toEqual({ origin: 'imported', sync: 'line', lines: 2 });
  await app.close();
});
