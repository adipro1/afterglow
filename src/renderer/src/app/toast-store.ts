import { create } from 'zustand';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export interface ToastAction {
  label: string;
  run: () => void;
}

export interface ToastMessage {
  id: number;
  text: string;
  detail: string | null;
  tone: ToastTone;
  action: ToastAction | null;
}

interface ToastState {
  /** Messages waiting to be shown; the first one is on screen. */
  queue: ToastMessage[];
}

export const useToast = create<ToastState>(() => ({ queue: [] }));

let nextId = 1;

/**
 * Show a short message at the top of the window. Messages queue up, so two in a row are both
 * read — except that a message identical to the last one just restarts it.
 */
export function toast(
  text: string,
  tone: ToastTone = 'info',
  detail: string | null = null,
  action: ToastAction | null = null,
): void {
  const msg = { id: nextId++, text, detail, tone, action };
  useToast.setState((s) => {
    const rest = s.queue.filter((m) => m.text !== text);
    // Something new pushes along a message that has nothing to act on.
    return { queue: [...rest, msg].slice(-3) };
  });
}

export function dismissToast(id: number): void {
  useToast.setState((s) => ({ queue: s.queue.filter((m) => m.id !== id) }));
}

/** Take back error messages about something that no longer exists. */
export function dismissErrors(): void {
  useToast.setState((s) => ({ queue: s.queue.filter((m) => m.tone !== 'error') }));
}
