import type { CSSProperties } from 'react';
import type { TrackRef } from '@shared/lyrics';
import { hash01 } from '@/animation/easing';
import { generatedPalette, seedFor, type ArtPalette } from './palette';
import './artwork.css';

/**
 * Album artwork. Real artwork (Spotify) is shown exactly as delivered — square, unfiltered.
 * Songs without artwork get an original cover drawn from their own colours.
 */
export const demoCovers: Record<string, { palette: ArtPalette; variant: 'signal' | 'dusk' }> = {
  'demo:delivered': { palette: { tint1: '#e9c27f', tint2: '#7187bd' }, variant: 'signal' },
  'demo:long-way-round': { palette: { tint1: '#f0a46a', tint2: '#c7667a' }, variant: 'dusk' },
};

export function Artwork({ track, size }: { track: TrackRef | null; size?: number }) {
  // No size → fill the parent (which must be square).
  const style = size ? { width: size, height: size } : { width: '100%', height: '100%' };
  if (track?.artworkUrl) {
    return (
      <img className="artwork" src={track.artworkUrl} alt="" style={style} draggable={false} />
    );
  }
  const cover = track ? demoCovers[track.key] : undefined;
  if (!cover && track) return <GeneratedCover track={track} style={style} />;
  return (
    <div className={`artwork artwork--${cover?.variant ?? 'blank'}`} style={style} aria-hidden>
      <span className="artwork__mark" />
    </div>
  );
}

/** A quiet cover for songs that come without one: two of the song's colours and a horizon. */
function GeneratedCover({ track, style }: { track: TrackRef; style: CSSProperties }) {
  const seed = seedFor(track.key);
  const { hue, accentHue } = generatedPalette(track.key);
  const vars = {
    '--hue': hue.toFixed(1),
    '--hue2': accentHue.toFixed(1),
    '--gx': `${(25 + hash01(3, seed) * 50).toFixed(1)}%`,
    '--gy': `${(30 + hash01(4, seed) * 30).toFixed(1)}%`,
    '--turn': `${(hash01(5, seed) * 50 - 25).toFixed(1)}deg`,
  } as CSSProperties;
  return (
    <div className="artwork artwork--generated" style={{ ...style, ...vars }} aria-hidden>
      <span className="artwork__mark" />
    </div>
  );
}
