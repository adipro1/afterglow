import { useEditor } from '@/lyrics/editor-store';
import { isControllable } from '@/playback/types';
import { runtime } from '@/state/playback';
import { toast } from './toast-store';

/** Next / previous song. While a song is being timed, playback stays on it. */
export function skipTrack(dir: 1 | -1): void {
  const src = runtime.source;
  if (!isControllable(src)) return;
  if (useEditor.getState().open) {
    if (dir < 0) src.seek(0);
    else toast('Close the timing editor to change song.');
    return;
  }
  if (dir > 0) src.next?.();
  else src.previous?.();
}

export function seekTo(ms: number): void {
  const src = runtime.source;
  if (isControllable(src)) src.seek(ms);
}
