import { useEffect, useState } from 'react';
import { dismissToast, useToast, type ToastMessage } from './toast-store';

const FADE_MS = 450;

/** How long a message stays: time to read it, longer when there is something to do about it. */
const holdMs = (m: ToastMessage, waiting: number) =>
  m.action ? 8000 : waiting > 0 ? 2400 : m.detail ? 6500 : 4000;

/** One short message at a time, top centre; fades after a few seconds. */
export function Toast() {
  const current = useToast((s) => s.queue[0]);
  const waiting = useToast((s) => Math.max(0, s.queue.length - 1));
  const [leaving, setLeaving] = useState(-1);
  /** The message being pointed at or focused: it waits. */
  const [held, setHeld] = useState(-1);
  const hover = held === current?.id;

  useEffect(() => {
    if (!current || hover) return;
    const { id } = current;
    const hold = setTimeout(() => setLeaving(id), holdMs(current, waiting));
    const gone = setTimeout(() => dismissToast(id), holdMs(current, waiting) + FADE_MS);
    return () => {
      clearTimeout(hold);
      clearTimeout(gone);
    };
  }, [current, waiting, hover]);

  const shown = !!current && leaving !== current.id;
  return (
    <div
      className={`toast toast--${current?.tone ?? 'info'} ${shown ? 'is-shown' : ''}`}
      role="status"
      aria-live="polite"
      data-testid="toast"
      onPointerEnter={() => setHeld(current?.id ?? -1)}
      onPointerLeave={() => setHeld(-1)}
      onFocus={() => setHeld(current?.id ?? -1)}
      onBlur={() => setHeld(-1)}
    >
      <span className="toast__dot" />
      <div>
        <div className="toast__text">{current?.text}</div>
        {current?.detail && <div className="toast__detail">{current.detail}</div>}
      </div>
      {current?.action && (
        <button
          className="btn btn--quiet toast__action"
          onClick={() => {
            current.action!.run();
            dismissToast(current.id);
          }}
        >
          {current.action.label}
        </button>
      )}
    </div>
  );
}
