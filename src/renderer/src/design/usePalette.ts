import { useEffect, useState } from 'react';
import type { TrackRef } from '@shared/lyrics';
import { demoCovers } from './Artwork';
import { generatedPalette, paletteFromPixels, type ArtPalette } from './palette';

const cache = new Map<string, ArtPalette>();
const SIZE = 40;

async function readCover(url: string): Promise<ArtPalette> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, SIZE, SIZE);
  return paletteFromPixels(ctx.getImageData(0, 0, SIZE, SIZE).data);
}

/** Read the covers of songs about to play: the first one now, the others in the background. */
export async function loadPalettes(
  songs: readonly { key?: string; artworkUrl?: string }[],
): Promise<void> {
  const load = async (s: (typeof songs)[number] | undefined) => {
    if (!s?.key || !s.artworkUrl || cache.has(s.key)) return;
    await readCover(s.artworkUrl).then(
      (p) => void cache.set(s.key!, p),
      () => undefined,
    );
  };
  await load(songs[0]);
  void (async () => {
    for (const s of songs.slice(1)) await load(s);
  })();
}

/** The colours of the song that's playing: from its cover, or its own generated pair. */
export function usePalette(track: TrackRef | null): ArtPalette {
  const [, redraw] = useState(0);
  const key = track?.key ?? '';
  const url = track?.artworkUrl;
  useEffect(() => {
    if (!url || cache.has(key)) return;
    let live = true;
    void readCover(url).then(
      (p) => {
        cache.set(key, p);
        if (live) redraw((n) => n + 1);
      },
      () => undefined, // an unreadable cover keeps the generated colours
    );
    return () => {
      live = false;
    };
  }, [key, url]);
  return demoCovers[key]?.palette ?? cache.get(key) ?? generatedPalette(key);
}
