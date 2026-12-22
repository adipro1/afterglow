import { useMemo, useRef, useState } from 'react';
import type { InterpretationPlan } from '@shared/interpretation';
import type { LyricLine, LyricsDocument, TrackRef } from '@shared/lyrics';
import { locate } from '@/lyrics/cursor';
import { distributeWords } from '@/lyrics/words';
import {
  Words,
  clamp,
  enter,
  lastBefore,
  mix,
  nudge,
  pulse,
  setData,
  setOpacity,
  setStyle,
  setText,
  setTransform,
  springs,
  transform,
  useClientSize,
  useMeasure,
  useTicker,
} from '@/engine';
import { formatTime } from '@/app/format';
import type { SceneProps } from '../types';

/**
 * Prelude — a restrained, typographic baseline: lyrics in a single floating window.
 *
 * The line being sung fills the window; the one before and the one after wait small and dim above
 * and below it. Every line's pose is computed from song time each frame (a blend between "line n
 * is current" and "line n+1 is current"), so nothing can flash, and seeking lands exactly.
 */

interface Entry {
  key: string;
  index: number; // -1 = title card
  text: string;
  line?: LyricLine;
}

interface Slot {
  y: number;
  scale: number;
  opacity: number;
}

/** How large a waiting line is set, compared with its own full size… */
const NEAR = 0.42;
/** …and compared with the line being sung: always clearly smaller, never tiny. */
const NEAR_LIMITS = [0.36, 0.55] as const;
const MIN_NEAR_PX = 13;
/** Lines start moving up this long before the first word, so it is sung in place. */
const LEAD_MS = 160;
/** A gap counts as an instrumental break once this long after a line ends… */
const BREAK_AFTER_MS = 1600;
/** …and stops counting this long before the next line, so the line "wakes" early. */
const BREAK_LEAD_MS = 900;

/** Letters as wide as two (Chinese, Japanese, Korean). */
const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;

/** Type size (% of the window's width) that lets a line fill it: short lines are set large. */
function fitSize(text: string): number {
  const n = text.length + (text.match(WIDE)?.length ?? 0) * 0.9;
  const oneLine = 80 / (0.53 * Math.max(4, n));
  const twoLines = (80 * 1.75) / (0.53 * Math.max(4, n));
  return clamp(Math.max(oneLine, Math.min(twoLines, 5.6)), 3.2, 9.4);
}

const bare = (w: string) => w.replace(/[^\p{L}\p{N}\p{M}'’]/gu, '');

/** The words the analysis found most telling, per line: they keep their colour once sung. */
function focusIn(plan: InterpretationPlan | null, line: number): ReadonlySet<string> {
  const s = plan?.sections.find((x) => line >= x.lines[0] && line < x.lines[1]);
  return new Set(s?.focusWords ?? []);
}

export function PreludeView({
  lyrics,
  track,
  interpretation,
  getTime,
}: Pick<SceneProps, 'lyrics' | 'track' | 'interpretation' | 'getTime'>) {
  const starts = useMemo(() => (lyrics?.lines ?? []).map((l) => l.startMs - LEAD_MS), [lyrics]);
  const [anchor, setAnchor] = useState(() => lastBefore(starts, getTime()));
  const anchorRef = useRef(anchor);
  const linesRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const breathRef = useRef<HTMLDivElement>(null);

  const entries = useMemo(() => visibleEntries(lyrics, track, anchor), [lyrics, track, anchor]);
  const { sizes, els } = useMeasure(linesRef, 'line', [entries]);
  const area = useClientSize(linesRef);
  const sizeAt = useMemo(() => {
    const all = (lyrics?.lines ?? []).map((l) => fitSize(l.text));
    const title = fitSize(track?.title ?? '');
    return (i: number) => all[i] ?? title;
  }, [lyrics, track]);

  useTicker(() => {
    const t = getTime();
    setText(timeRef.current, formatTime(t));

    const at = lastBefore(starts, t);
    if (at !== anchorRef.current) {
      anchorRef.current = at;
      setAnchor(at); // mounts lines that are still invisible, two away from the current one
    }

    const lines = lyrics?.lines ?? [];
    const k = at < 0 ? 1 : enter(t, starts[at]!, springs.glide);
    const height = (i: number) => sizes.current.get(i < 0 ? 'title' : (lines[i]?.id ?? ''))?.h ?? 0;
    const width = area.current.w || 800;
    const unit = width * 0.034;
    const near = (i: number, current: number) => {
      const own = sizeAt(i);
      const cur = sizeAt(current);
      const size = clamp(own * NEAR, cur * NEAR_LIMITS[0], cur * NEAR_LIMITS[1]);
      return Math.min(1, Math.max(size, (MIN_NEAR_PX / width) * 100) / own);
    };
    const before = layout(at - 1, height, near, unit);
    const now = layout(at, height, near, unit);

    // Dim only in real instrumental breaks — not in the half-second breaths between lines.
    const pos = locate({ lines }, t);
    const ended = lines[pos.lastStartedIndex];
    const next = lines[pos.lastStartedIndex + 1];
    const breakLen = ended && next ? next.startMs - ended.endMs : 0;
    const inBreak =
      ended && breakLen > BREAK_AFTER_MS + BREAK_LEAD_MS + 600
        ? pulse(
            t,
            ended.endMs + BREAK_AFTER_MS,
            700,
            breakLen - BREAK_AFTER_MS - BREAK_LEAD_MS - 700,
            700,
          )
        : 0;

    for (const e of entries) {
      const el = els.current.get(e.index < 0 ? 'title' : e.line!.id);
      if (!el) continue;
      const a = before(e.index);
      const b = now(e.index);
      const dim = e.index === at && at >= 0 ? 1 - 0.6 * inBreak : 1;
      setTransform(el, transform({ y: mix(a.y, b.y, k), scale: mix(a.scale, b.scale, k) }));
      setOpacity(el, mix(a.opacity, b.opacity, clamp(k)) * dim);
      setData(el, 'current', e.index === at ? '1' : '0');
      // The small heading is only readable at full size, so it belongs to the current line alone.
      const heading = el.querySelector<HTMLElement>('.pl__eyebrow');
      if (heading)
        setOpacity(heading, e.index === at ? clamp(k) : e.index === at - 1 ? 1 - clamp(k) : 0);
      if (e.line) lightWords(el, e.line, e.index - at, t, k);
    }

    // A long break: a thread of light grows towards the next line, so the wait has a shape.
    const breath = breathRef.current;
    if (breath) {
      const p = ended && next ? clamp((t - ended.endMs) / Math.max(1, breakLen)) : 0;
      setOpacity(breath, breakLen >= 4000 ? inBreak : 0);
      setTransform(breath, `scaleX(${p.toFixed(4)})`);
    }
  });

  return (
    <div className="prelude" data-testid="prelude">
      <div className="prelude__header">
        <span className="caps">
          {track ? `${track.title} — ${track.artists.join(', ')}` : 'Waiting for playback'}
        </span>
        <span className="prelude__time tabular">
          <span ref={timeRef}>0:00</span>
          <span className="prelude__time-total"> / {formatTime(track?.durationMs ?? 0)}</span>
        </span>
      </div>
      <div className="prelude__lines" ref={linesRef}>
        {entries.map((e) => (
          <div
            key={e.key}
            className={`pl ${e.line ? '' : 'pl--title'}`}
            data-line={e.line?.id ?? 'title'}
            data-testid={e.index === anchor ? 'current-line' : undefined}
            style={{ opacity: 0, fontSize: `${fitSize(e.text).toFixed(2)}cqw` }}
          >
            {!e.line && <span className="pl__eyebrow caps">Now playing</span>}
            {e.line?.singer === 'feat' && <span className="pl__eyebrow caps">feat.</span>}
            <span className="pl__text" dir="auto">
              {e.line ? <Line line={e.line} focus={focusIn(interpretation, e.index)} /> : e.text}
            </span>
          </div>
        ))}
      </div>
      <div className="prelude__breath" ref={breathRef} style={{ opacity: 0 }} aria-hidden />
    </div>
  );
}

function Line({ line, focus }: { line: LyricLine; focus: ReadonlySet<string> }) {
  const words = useMemo(() => wordsOf(line), [line]);
  return (
    <Words
      words={words}
      wordClass="w"
      attr="state"
      initial="next"
      classOf={(w) => (focus.has(bare(w.text)) ? 'is-focus' : '')}
    />
  );
}

const timed = new WeakMap<LyricLine, NonNullable<LyricLine['words']>>();
/** A line's word times; line-synced lyrics get theirs spread over the line. */
function wordsOf(line: LyricLine) {
  let w = timed.get(line);
  if (!w) {
    w = line.words?.length ? line.words : distributeWords(line.text, line.startMs, line.endMs);
    timed.set(line, w);
  }
  return w;
}

/** Each word of the current line rises into the light as it is sung. */
function lightWords(el: HTMLElement, line: LyricLine, slot: number, t: number, k: number) {
  const spans = el.querySelectorAll<HTMLElement>('.w');
  const words = wordsOf(line);
  for (let i = 0; i < spans.length; i++) {
    const w = words[i];
    const s = slot !== 0 || !w ? 1 : enter(t, w.startMs - 70, springs.glide);
    const waiting = mix(1, 0.3, clamp(k));
    setStyle(spans[i], 'opacity', slot === 0 ? mix(waiting, 1, clamp(s)).toFixed(3) : '1');
    // A small lift as the voice reaches the word; at rest every word is on the baseline.
    const lift = slot === 0 && w ? nudge(t - w.startMs + 60, 130) : 0;
    setTransform(spans[i], lift ? `translateY(${(-0.05 * lift).toFixed(4)}em)` : 'none');
    const singing =
      slot === 0 && w && t >= w.startMs - 40 && t < Math.max(w.endMs, w.startMs + 200);
    setData(
      spans[i],
      'state',
      singing ? 'now' : slot < 0 || (slot === 0 && s > 0.5) ? 'past' : 'next',
    );
  }
}

function visibleEntries(
  lyrics: LyricsDocument | null,
  track: TrackRef | null,
  anchor: number,
): Entry[] {
  const out: Entry[] = [];
  const lines = lyrics?.lines ?? [];
  for (let i = anchor - 3; i <= anchor + 3; i++) {
    if (i === -1 && track) out.push({ key: `title:${track.key}`, index: -1, text: track.title });
    else if (i >= 0 && i < lines.length)
      out.push({ key: lines[i]!.id, index: i, text: lines[i]!.text, line: lines[i]! });
  }
  return out;
}

/** Where every line sits while line `at` is the current one, from the lines' real heights. */
function layout(
  at: number,
  h: (i: number) => number,
  near: (i: number, current: number) => number,
  unit: number,
): (i: number) => Slot {
  const h0 = h(at);
  const prevTop = -h0 / 2 - unit - h(at - 1) * near(at - 1, at);
  const nextTop = h0 / 2 + unit;
  return (i) => {
    const d = i - at;
    if (d === 0) return { y: -h0 / 2, scale: 1, opacity: 1 };
    if (d === -1) return { y: prevTop, scale: near(i, at), opacity: 0.4 };
    if (d === 1) return { y: nextTop, scale: near(i, at), opacity: 0.48 };
    const far = near(i, at) * 0.8;
    if (d < 0) return { y: prevTop - unit - h(i) * far, scale: far, opacity: 0 };
    return { y: nextTop + h(at + 1) * near(at + 1, at) + unit, scale: far, opacity: 0 };
  };
}
