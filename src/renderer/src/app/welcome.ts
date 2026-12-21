import { toast } from './toast-store';

const KEY = 'afterglow:welcomed';

/** The very first time the app opens, say how to begin. Never again after that. */
export function welcome(): (() => void) | undefined {
  if (window.__afterglowTest) return;
  try {
    if (localStorage.getItem(KEY)) return;
  } catch {
    return;
  }
  const t = setTimeout(() => {
    localStorage.setItem(KEY, '1');
    toast(
      'Press Space to play the demo song',
      'info',
      'Drop in your own music and lyrics any time. Press ? for all shortcuts.',
    );
  }, 1400);
  return () => clearTimeout(t);
}
