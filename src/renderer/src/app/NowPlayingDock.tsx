import {
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { EdgePanel } from '@/design/EdgePanel';
import { Artwork } from '@/design/Artwork';
import { Icon } from '@/design/Icon';
import { setText, setTransform } from '@/engine/style';
import { useTicker } from '@/engine/ticker';
import { runtime, usePlayback } from '@/state/playback';
import { isControllable } from '@/playback/types';
import { formatTime } from './hooks';
import { SongMap } from './SongMap';
import { skipTrack } from './transport';

export function NowPlayingDock({ hidden }: { hidden: boolean }) {
  const track = usePlayback((s) => s.track);
  const isPlaying = usePlayback((s) => s.isPlaying);
  // Re-render when the source changes (demo <-> your own files).
  usePlayback((s) => s.sourceKind);
  const fillRef = useRef<HTMLDivElement>(null);
  const elapsedRef = useRef<HTMLSpanElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const lastSecond = useRef(-1);
  const scrubbing = useRef<number | null>(null);

  const duration = track?.durationMs ?? 0;
  const src = runtime.source;
  const controllable = isControllable(src);

  useTicker(({ now }) => {
    const pos = scrubbing.current ?? runtime.position(now);
    const p = duration ? pos / duration : 0;
    setTransform(fillRef.current, `scaleX(${p.toFixed(5)})`);
    const sec = Math.floor(pos / 1000);
    if (sec !== lastSecond.current) {
      lastSecond.current = sec;
      setText(elapsedRef.current, formatTime(pos));
      barRef.current?.setAttribute('aria-valuenow', String(sec));
      barRef.current?.setAttribute(
        'aria-valuetext',
        `${formatTime(pos)} of ${formatTime(duration)}`,
      );
    }
  });

  const posFromPointer = (e: ReactPointerEvent) => {
    const r = barRef.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * duration;
  };

  const onDown = (e: ReactPointerEvent) => {
    if (!controllable) return;
    barRef.current!.setPointerCapture(e.pointerId);
    scrubbing.current = posFromPointer(e);
  };
  const onMove = (e: ReactPointerEvent) => {
    if (scrubbing.current !== null) scrubbing.current = posFromPointer(e);
  };
  const onUp = () => {
    if (scrubbing.current === null || !controllable) return;
    src.seek(scrubbing.current);
    scrubbing.current = null;
  };

  // Left and right work everywhere; the bar itself also has the other usual slider keys.
  const onKey = (e: ReactKeyboardEvent) => {
    if (!controllable) return;
    const by = { ArrowUp: 5000, ArrowDown: -5000, PageUp: 15_000, PageDown: -15_000 }[e.key];
    if (e.key === 'Home') src.seek(0);
    else if (e.key === 'End') src.seek(Math.max(0, duration - 1000));
    else if (by) src.seek(Math.max(0, Math.min(duration, runtime.position() + by)));
    else return;
    e.preventDefault();
  };

  return (
    <EdgePanel
      className={`dock ${hidden ? 'is-hidden' : ''}`}
      intensity="quiet"
      radius={12}
      data-testid="now-playing"
    >
      <div className="dock__row">
        <Artwork track={track} size={46} />
        <div className="dock__meta">
          <div className="dock__title" data-testid="track-title">
            {track?.title ?? 'Nothing playing'}
          </div>
          <div className="dock__artist">{track?.artists.join(', ') ?? '—'}</div>
        </div>
        {controllable && (
          <div className="dock__transport">
            <button className="iconbtn" aria-label="Previous" onClick={() => skipTrack(-1)}>
              <Icon name="previous" size={14} />
            </button>
            <button
              className="iconbtn iconbtn--primary"
              aria-label={isPlaying ? 'Pause' : 'Play'}
              data-testid="play-toggle"
              onClick={() => (isPlaying ? src.pause() : src.play())}
            >
              <Icon name={isPlaying ? 'pause' : 'play'} size={14} />
            </button>
            <button className="iconbtn" aria-label="Next" onClick={() => skipTrack(1)}>
              <Icon name="next" size={14} />
            </button>
          </div>
        )}
      </div>
      <div className="dock__progress">
        <span ref={elapsedRef} className="dock__time tabular">
          0:00
        </span>
        <div
          ref={barRef}
          className={`dock__bar ${controllable ? 'is-seekable' : ''}`}
          role="slider"
          tabIndex={controllable ? 0 : -1}
          aria-label="Song position"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration / 1000)}
          onKeyDown={onKey}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={() => (scrubbing.current = null)}
        >
          <div className="dock__track" />
          <SongMap durationMs={duration} />
          <div ref={fillRef} className="dock__fill" />
        </div>
        <span className="dock__time dock__time--total tabular">{formatTime(duration)}</span>
      </div>
    </EdgePanel>
  );
}
