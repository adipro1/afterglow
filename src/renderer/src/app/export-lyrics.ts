import type { LyricsDocument, TrackRef } from '@shared/lyrics';
import { toLrc } from '@/lyrics/formats';
import { toast } from './toast-store';

/** Save lyrics as an .lrc file where the user chooses, and say how it went. */
export async function exportText(track: TrackRef, text: string): Promise<void> {
  try {
    const saved = await window.afterglow?.lyrics.export({
      fileName: `${track.artists[0] ?? 'Lyrics'} - ${track.title}`.slice(0, 240) + '.lrc',
      text,
    });
    if (saved) toast('Lyrics exported.', 'success');
  } catch {
    toast('The lyrics couldn’t be exported. Try another folder.', 'error');
  }
}

export const exportLyrics = (track: TrackRef, lyrics: LyricsDocument) =>
  exportText(
    track,
    toLrc(lyrics, {
      title: track.title,
      artist: track.artists.join(', '),
      album: track.album,
      lengthMs: track.durationMs,
    }),
  );
