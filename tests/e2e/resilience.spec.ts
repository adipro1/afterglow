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

  /** Every pose of the scene's camera and lines over two seconds of real playback. */
  const poses = () =>
    page.evaluate(async () => {
      window.__afterglowTest!.freezeAt(13_600);
      window.__afterglowTest!.play();
      const camera = new Set<string>();
      const lines = new Map<Element, Set<string>>();
      const until = performance.now() + 2200;
      while (performance.now() < until) {
        await new Promise((r) => requestAnimationFrame(r));
        const layer = document.querySelector('.scene-layer[data-phase="live"]')!;
        const rig = layer.querySelector<HTMLElement>('[class*="__rig"], [class*="__space"]');
        if (rig) camera.add(rig.style.transform);
        for (const el of layer.querySelectorAll<HTMLElement>('.thread-item--msg, .pl')) {
          if (!lines.has(el)) lines.set(el, new Set());
          lines.get(el)!.add(el.style.transform);
        }
      }
      return { camera: camera.size, line: Math.max(0, ...[...lines.values()].map((x) => x.size)) };
    });

  for (const [scene, variation] of scenes) {
    test(`${scene}/${variation}: nothing travels or drifts (and it does without the setting)`, async () => {
      await selectScene(page, scene, variation);
      const still = await poses();
      expect(still.camera).toBeLessThanOrEqual(1);
      expect(still.line).toBeLessThanOrEqual(6); // steps, not a journey
      // The same measurement must see motion when motion is on, or it proves nothing.
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.waitForTimeout(300);
      const moving = await poses();
      if (scene === 'messages') expect(moving.camera).toBeGreaterThan(20);
      if (variation === 'thread' || variation === 'window') expect(moving.line).toBeGreaterThan(12);
      await page.emulateMedia({ reducedMotion: 'reduce' });
    });
  }
});

test.describe('Changing scenes and songs', () => {
  test.beforeAll(async () => {
    ({ app, page } = await launch());
  });
  test.afterAll(async () => app?.close());

  test('reduced motion cross-fades between scenes instead of blinking', async () => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await selectScene(page, 'messages', 'thread');
    await freezeAt(page, 21_000);
    await page.waitForTimeout(600);
    const { darkest, between } = await page.evaluate(async () => {
      window.__afterglowTest!.selectScene('messages', 'drift');
      let darkest = 9;
      let between = 0;
      const until = performance.now() + 700;
      while (performance.now() < until) {
        await new Promise((r) => requestAnimationFrame(r));
        const o = [...document.querySelectorAll('.scene-layer')].map((el) =>
          Number(getComputedStyle(el).opacity),
        );
        darkest = Math.min(
          darkest,
          o.reduce((a, b) => a + b, 0),
        );
        if (o.some((x) => x > 0.05 && x < 0.95)) between++;
      }
      return { darkest, between };
    });
    expect(darkest).toBeGreaterThan(0.6);
    expect(between).toBeGreaterThan(8);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
  });

  test('switching quickly never flashes to black', async () => {
    await selectScene(page, 'messages', 'thread');
    await freezeAt(page, 21_000);
    const darkest = await page.evaluate(async () => {
      const pick = window.__afterglowTest!.selectScene;
      let low = 9;
      pick('messages', 'drift');
      const t0 = performance.now();
      let second = false;
      while (performance.now() - t0 < 1500) {
        await new Promise((r) => requestAnimationFrame(r));
        if (!second && performance.now() - t0 > 200) {
          second = true;
          pick('messages', 'lockscreen');
        }
        const lit = [...document.querySelectorAll('.scene-layer')].reduce(
          (sum, el) => sum + Number(getComputedStyle(el).opacity),
          0,
        );
        low = Math.min(low, lit);
      }
      return low;
    });
    expect(darkest).toBeGreaterThan(0.12);
    await expect(page.locator('.scene-layer')).toHaveCount(1);
  });

  test('a song on its way out keeps its own colours', async () => {
    await selectScene(page, 'messages', 'thread');
    await freezeAt(page, 36_200);
    const tint = (phase: string) =>
      page.evaluate((p) => {
        const el = document.querySelector(`.scene-layer[data-phase="${p}"]`);
        return el && getComputedStyle(el).getPropertyValue('--tint-2');
      }, phase);
    const before = await tint('live');
    await page.evaluate(() => window.__afterglowTest!.selectTrack(1));
    await page.waitForTimeout(120);
    expect(await tint('exit')).toBe(before);
    await page.waitForTimeout(1300);
    expect(await tint('live')).not.toBe(before);
    await page.evaluate(() => window.__afterglowTest!.selectTrack(0));
    await page.waitForTimeout(1300);
  });

  test('Ctrl+R does not reload the app', async () => {
    await page.evaluate(() => ((window as unknown as { stays: boolean }).stays = true));
    await app.evaluate(({ BrowserWindow }) => {
      const wc = BrowserWindow.getAllWindows()[0]!.webContents;
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'R', modifiers: ['control'] });
      wc.sendInputEvent({ type: 'keyUp', keyCode: 'R', modifiers: ['control'] });
    });
    await page.waitForTimeout(800);
    expect(await page.evaluate(() => 'stays' in window)).toBe(true);
    expect(await app.evaluate(({ Menu }) => Menu.getApplicationMenu())).toBeNull();
  });

  test('the page can only reach the app’s own files', async () => {
    expect(page.url()).toMatch(/^app:\/\/afterglow\//);
    const reach = (u: string) =>
      page.evaluate(
        (url) =>
          fetch(url).then(
            (r) => r.status,
            () => 'blocked',
          ),
        u,
      );
    expect(await reach('app://afterglow/index.html')).toBe(200);
    expect(await reach('app://afterglow/..%2Fmain%2Findex.js')).not.toBe(200);
    expect(await reach('file:///C:/Windows/win.ini')).toBe('blocked');
  });

  test('the shortcuts list keeps keys away from the timing editor behind it', async () => {
    await page.keyboard.press('t');
    const count = page.getByTestId('timed-count');
    const before = await count.textContent();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Shift+?');
    await page.keyboard.press('Backspace');
    await expect(count).toHaveText(before!);
    await page.screenshot({ path: join(shots, 'shortcuts-over-editor.png') });
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('shortcuts')).toHaveCount(0);
    await expect(page.getByTestId('timing-editor')).toBeVisible();
    await page.keyboard.press('l'); // the panel would open behind the editor
    await expect(page.getByTestId('lyrics-panel')).not.toHaveClass(/is-open/);
    await page.keyboard.press('Backspace'); // and now it reaches the editor again
    await expect(count).not.toHaveText(before!);
  });
});

test('the next song never shows in the scene that is leaving', async () => {
  // A fresh start: the next song's scene has not been loaded yet.
  ({ app, page } = await launch());
  await page.evaluate(() => window.__afterglowTest!.setDirector('auto'));
  await freezeAt(page, 21_000);
  await page.waitForTimeout(1200);
  const r = await page.evaluate(async () => {
    const old = document.querySelector('.scene-layer')!;
    const before = window.__afterglowTest!.director();
    window.__afterglowTest!.selectTrack(1);
    let leaked = 0;
    let frames = 0;
    while (old.isConnected && frames < 200) {
      if (old.textContent!.includes('Long Way Round')) leaked++;
      frames++;
      await new Promise((f) => requestAnimationFrame(f));
    }
    const after = window.__afterglowTest!.director();
    return {
      leaked,
      frames,
      changed: before.sceneId !== after.sceneId || before.variation !== after.variation,
    };
  });
  expect(r.changed).toBe(true);
  expect(r.frames).toBeGreaterThan(5);
  expect(r.leaked).toBe(0);
  await app.close();
});

/** A WAV that differs only at its start and ends in two seconds of silence. */
function song(hz: number): Buffer {
  const rate = 8000;
  const n = rate * 6;
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + n * 2, 4);
  b.write('WAVEfmt ', 8);
  [16, 0x10001, rate, rate * 2, 0x100002].forEach((v, i) => b.writeUInt32LE(v, 16 + i * 4));
  b.write('data', 36);
  b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < rate * 4; i++)
    b.writeInt16LE(Math.round(Math.sin((i / rate) * 2 * Math.PI * hz) * 500), 44 + i * 2);
  return b;
}

test('two songs of the same length with silent endings stay two songs', async () => {
  ({ app, page } = await launch());
  const f = (name: string, hz: number) => ({ name, mimeType: 'audio/wav', buffer: song(hz) });
  await page
    .getByTestId('audio-file-input')
    .setInputFiles([f('First Song.wav', 220), f('Second Song.wav', 330)]);
  await expect(page.getByTestId('track-title')).toHaveText('First Song');
  expect((await importLyrics('[00:01.00]Only for the first')).ok).toBe(true);
  await page.keyboard.press('n');
  await expect(page.getByTestId('track-title')).toHaveText('Second Song');
  expect((await page.evaluate(() => window.__afterglowTest!.lyrics())).lines).toBe(0);
  await app.close();
});

test('imported lyrics are still there after a restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'afterglow-e2e-'));
  ({ app, page } = await launch(undefined, dir));
  const r = await importLyrics('[00:05.00]Kept on this computer\n[00:09.00]And found again');
  expect(r.ok, r.message).toBe(true);
  await app.close();
  ({ app, page } = await launch(undefined, dir));
  await expect
    .poll(() => page.evaluate(() => window.__afterglowTest!.lyrics()))
    .toEqual({ origin: 'imported', sync: 'line', lines: 2 });
  await app.close();
});
