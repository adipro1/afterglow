import { hash01 } from '@/animation/easing';

/**
 * Two colours per song, taken from its cover: `tint1` (a light accent, used for glowing text) and
 * `tint2` (a mid tone, used behind white text). Whatever the cover looks like, lightness and
 * strength stay within limits, so text is always readable and nothing turns neon.
 */
export interface ArtPalette {
  tint1: string;
  tint2: string;
}

const LIGHT = { accent: 0.83, body: 0.56 };

const oklch = (l: number, c: number, h: number) =>
  `oklch(${l} ${c.toFixed(3)} ${(((h % 360) + 360) % 360).toFixed(1)})`;

export const paletteFromHues = (
  main: { h: number; c: number },
  accent: { h: number; c: number },
): ArtPalette => ({
  tint1: oklch(LIGHT.accent, Math.min(accent.c, 0.11), accent.h),
  tint2: oklch(LIGHT.body, Math.min(main.c, 0.12), main.h),
});

const toLinear = (v: number) => {
  const x = v / 255;
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
};

/** sRGB (0…255) → OKLCH, where equal steps look equal to the eye. */
export function rgbToOklch(r8: number, g8: number, b8: number) {
  const r = toLinear(r8);
  const g = toLinear(g8);
  const b = toLinear(b8);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return {
    l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    c: Math.hypot(A, B),
    h: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360,
  };
}

const BINS = 24;
const arc = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

/** The palette of an image, from its RGBA pixels (a small copy is plenty). */
export function paletteFromPixels(px: ArrayLike<number>): ArtPalette {
  const bins = Array.from({ length: BINS }, () => ({ w: 0, x: 0, y: 0, c: 0 }));
  let total = 0;
  let count = 0;
  for (let i = 0; i + 3 < px.length; i += 4) {
    if (px[i + 3]! < 128) continue;
    count++;
    const { l, c, h } = rgbToOklch(px[i]!, px[i + 1]!, px[i + 2]!);
    // Near-black, near-white and grey pixels have no hue worth speaking of.
    if (c < 0.025 || l < 0.12 || l > 0.97) continue;
    const w = c * (1 - Math.abs(l - 0.6) * 0.8);
    const bin = bins[Math.floor((h / 360) * BINS) % BINS]!;
    const rad = (h * Math.PI) / 180;
    bin.w += w;
    bin.x += w * Math.cos(rad);
    bin.y += w * Math.sin(rad);
    bin.c += w * c;
    total += w;
  }
  // A black-and-white cover gets a black-and-white room: soft paper and steel.
  if (!count || total / count < 0.004)
    return paletteFromHues({ h: 265, c: 0.03 }, { h: 80, c: 0.025 });
  const peaks = bins
    .filter((b) => b.w > 0)
    .map((b) => ({ w: b.w, c: b.c / b.w, h: ((Math.atan2(b.y, b.x) * 180) / Math.PI + 360) % 360 }))
    .sort((a, b) => b.w - a.w);
  const main = peaks[0]!;
  const other = peaks.find((p) => arc(p.h, main.h) >= 40 && p.w >= main.w * 0.08);
  const strong = (p: { h: number; c: number }) => ({ h: p.h, c: Math.max(p.c, 0.06) });
  return paletteFromHues(strong(main), strong(other ?? { h: main.h + 24, c: main.c * 0.8 }));
}

/** A steady number for a song, so everything "random" about it is the same every time. */
export function seedFor(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193);
  return (h >>> 0) % 1_000_003;
}

/** Songs without a cover get a colour pair of their own (and a cover drawn with it). */
export function generatedPalette(key: string): ArtPalette & { hue: number; accentHue: number } {
  const seed = seedFor(key);
  const hue = hash01(1, seed) * 360;
  const accentHue = hue + 70 + hash01(2, seed) * 130;
  return { hue, accentHue, ...paletteFromHues({ h: hue, c: 0.11 }, { h: accentHue, c: 0.1 }) };
}
