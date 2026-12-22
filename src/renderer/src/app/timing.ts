import { editor, useEditor } from '@/lyrics/editor-store';
import { toast } from './toast-store';
import { useUi } from './ui';

/** Open the timing editor on the song that's playing (T, or the button in the Lyrics panel). */
export function openTimingEditor(): void {
  useUi.getState().toggleLyricsPanel(false);
  if (editor.openForCurrent() === 'recovered')
    toast('Picked up your unsaved timing where you left it.');
}

/** Open or close the lyrics panel. While timing, the editor stands in its place. */
export function toggleLyrics(): void {
  if (!useEditor.getState().open) useUi.getState().toggleLyricsPanel();
}
