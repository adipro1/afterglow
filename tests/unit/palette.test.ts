import { describe, expect, it } from 'vitest';
import { generatedPalette, paletteFromPixels, rgbToOklch, seedFor } from '@/design/palette';

/** A flat picture: `share` of the pixels in the first colour, the rest in the second. */
const picture = (a: number[], b: number[] = a, share = 0.5) =>
  Array.from({ length: 400 }, (_, i) => [...(i < 400 * share ? a : b), 255]).flat();
const parse = (s: string) => {
  const m = /^oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)$/.exec(s)!;
  return { l: Number(m[1]), c: Number(m[2]), h: Number(m[3]) };
};

describe('palette', () => {
  it('converts known colours', () => {
    expect(rgbToOklch(255, 255, 255).l).toBeCloseTo(1, 2);
    expect(rgbToOklch(0, 0, 0).l).toBeCloseTo(0, 5);
    const red = rgbToOklch(255, 0, 0);
    expect(red.l).toBeCloseTo(0.628, 2);
    expect(red.h).toBeCloseTo(29.2, 0);
  });

  it('takes the main colour and a contrasting accent from the cover', () => {
    const blue = rgbToOklch(40, 70, 190).h;
    const orange = rgbToOklch(230, 130, 40).h;
    const p = paletteFromPixels(picture([40, 70, 190], [230, 130, 40], 0.8));
    expect(Math.abs(parse(p.tint2).h - blue)).toBeLessThan(8);
    expect(Math.abs(parse(p.tint1).h - orange)).toBeLessThan(8);
  });

  it('is always light enough to read and never neon, whatever the cover', () => {
    const covers = [
      [255, 0, 255],
      [3, 3, 10],
      [250, 250, 245],
      [90, 0, 0],
      [0, 255, 0],
    ];
    for (const c of covers) {
      const p = paletteFromPixels(picture(c));
      expect(parse(p.tint1).l).toBeGreaterThan(0.8);
      expect(parse(p.tint1).c).toBeLessThanOrEqual(0.11);
      expect(parse(p.tint2).l).toBeLessThan(0.6);
    }
  });

  it('keeps black-and-white covers quiet, and copes with empty or see-through ones', () => {
    for (const px of [picture([128, 128, 128]), [], [255, 0, 0, 0]])
      expect(parse(paletteFromPixels(px).tint1).c).toBeLessThan(0.05);
  });

  it('gives every song without a cover its own steady colours', () => {
    expect(generatedPalette('a')).toEqual(generatedPalette('a'));
    expect(generatedPalette('a').tint1).not.toBe(generatedPalette('b').tint1);
    expect(seedFor('demo:delivered')).toBe(seedFor('demo:delivered'));
  });
});
