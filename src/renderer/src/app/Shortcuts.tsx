import { useEffect, useRef } from 'react';
import { Icon } from '@/design/Icon';
import { useUi } from './ui';

const KEYS: [string, string][] = [
  ['Space', 'Play or pause'],
  ['← →', 'Back or forward 5 seconds'],
  ['N P', 'Next or previous song'],
  ['F', 'Full screen'],
  ['L', 'Lyrics panel'],
  ['T', 'Time the lyrics'],
  ['S', 'Next scene'],
  ['V', 'Next variation of the scene'],
  ['A', 'Let the director choose scenes'],
  ['X', 'Skip this scene here'],
  ['?', 'This list'],
  ['Esc', 'Close'],
];

/** Every keyboard shortcut in one place (press ?). */
export function Shortcuts() {
  const open = useUi((s) => s.shortcuts);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => before?.focus?.();
  }, [open]);
  if (!open) return null;
  const close = () => useUi.setState({ shortcuts: false });
  return (
    <div className="shortcuts" onClick={close} data-testid="shortcuts">
      <div
        className="shortcuts__card"
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        onClick={(e) => e.stopPropagation()}
        // The only control in here is Close: keep the focus on it.
        onKeyDown={(e) => e.key === 'Tab' && e.preventDefault()}
      >
        <div className="shortcuts__head">
          Keyboard shortcuts
          <button className="iconbtn" aria-label="Close" ref={closeRef} onClick={close}>
            <Icon name="close" size={14} />
          </button>
        </div>
        <dl>
          {KEYS.map(([k, what]) => (
            <div key={k}>
              <dt>
                {k.split(' ').map((x) => (
                  <kbd key={x}>{x}</kbd>
                ))}
              </dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
