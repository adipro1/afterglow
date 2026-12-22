import { useMemo, useRef } from 'react';
import {
  Rig,
  ambient,
  clamp,
  enter,
  hash01,
  makeField,
  mix,
  motePose,
  ramp,
  sectionLift,
  setOpacity,
  setSteppedBlur,
  setStyle,
  setTransform,
  smoothstep,
  springs,
  transform,
  useClientHeight,
  useMeasure,
  useTicker,
} from '@/engine';
import type { SceneProps } from '../types';
import { Bubble, TypingBubble, applyReaction, applySungWords, applyTypingDots } from './Bubble';
import type { ConversationPlan, PlannedMessage } from './plan';
import type { ConversationStructure } from './useConversation';

const KEEP = 6;
/** Per step back into the dark: distance (px), blur (px), fade. */
const STEP = { z: 210, blur: 1.4, fade: 0.27 };
/** Older lines start making room this long before the next one arrives. */
const CLEAR_MS = 260;
/** The typing dots wait this long, while the line before them moves out of the way. */
const DOTS_MS = 190;
/** The scene's perspective (drift.css), and where its vanishing point sits (share of height). */
const VIEW = { depth: 1400, y: 0.35 };
const BOKEH = 14;

/** When a line starts to exist in the scene: a sent one is there from its first typed word. */
const claimAt = (m: PlannedMessage) => m.composeFrom ?? m.appearAt;

/**
 * Drift — no interface at all. Each line hangs in space, large; as the next one comes the older
 * ones first make room, then recede into the dark, losing focus like a lens pulling past them.
 * Received lines arrive from in front of the glass. Sent lines are written in the air word by
 * word, and the bubble closes around them as they are sent.
 */
export function Drift({
  track,
  getTime,
  plan,
  structure,
  seed,
  interpretation,
}: SceneProps & { plan: ConversationPlan; structure: ConversationStructure }) {
  const from = Math.max(0, structure.landed - KEEP + 1);
  // The next line is mounted (invisible) ahead of time, so its real size is known when the
  // others make room for it.
  const shown = useMemo(
    () => plan.messages.slice(from, structure.landed + 2),
    [plan, from, structure.landed],
  );

  const fieldRef = useRef<HTMLDivElement>(null);
  const glowInRef = useRef<HTMLDivElement>(null);
  const glowOutRef = useRef<HTMLDivElement>(null);
  const bokehRef = useRef<HTMLDivElement>(null);
  const { sizes, els } = useMeasure(fieldRef, 'drift', [shown, track]);
  const fieldH = useClientHeight(fieldRef);

  const bokeh = useMemo(
    () =>
      makeField(seed, {
        count: BOKEH,
        minSize: 30,
        maxSize: 150,
        minPeriod: 26_000,
        maxPeriod: 56_000,
      }),
    [seed],
  );

  useTicker(() => {
    const t = getTime();
    const cqh = fieldH.current / 100;
    const height = (key: string) => sizes.current.get(key)?.h ?? 0;
    const typingH = height('typing');
    const gap = 3.6 * cqh;
    /** Bottom edge of the front line, below the middle of the scene. */
    const front = 21 * cqh;
    /** Lines dissolve before they reach the top edge, however tall or deep they are. */
    const horizon = (VIEW.y - 0.5) * 100 * cqh;
    const nearTop = (y: number, z: number) => {
      const seen = horizon + (y - horizon) * (VIEW.depth / (VIEW.depth - z));
      return smoothstep(-47 * cqh, -37 * cqh, seen);
    };

    // ── Front to back: how far up and how deep each line sits.
    let above = 0;
    let depth = 0;
    for (let j = shown.length - 1; j >= 0; j--) {
      const m = shown[j]!;
      const el = els.current.get(m.id);
      const h = height(m.id);
      const claim = claimAt(m);
      const room = enter(t, claim - CLEAR_MS, springs.glide);
      // The typing dots need a little room of their own, before the line itself does.
      const dots = m.typingFrom === null ? 0 : enter(t, m.typingFrom, springs.glide) * (1 - room);

      if (el) {
        const out = m.side === 'out';
        const side = out ? 1 : -1;
        const x = side * (5 + hash01(m.index, seed) * 6);
        const s = enter(t, m.appearAt, springs.land);
        const y = front - above - h + (1 - s) * (out ? 7 : 2) * cqh;
        const z = -depth * STEP.z + (1 - s) * (out ? 60 : 340);
        const rotY = side * -5 * (1 - Math.min(depth, 3) / 4);
        setTransform(
          el,
          `translate3d(calc(${x.toFixed(2)}cqw - 50%), ${y.toFixed(1)}px, ${z.toFixed(1)}px) rotateY(${rotY.toFixed(2)}deg)`,
        );
        setOpacity(
          el,
          ramp(t, claim, 180) * clamp(1.06 - depth * STEP.fade) * (depth < 0.5 ? 1 : nearTop(y, z)),
        );
        // Blur in half-pixel steps, and none near the front, so the GPU only re-blurs when a
        // line actually moves back a step.
        setSteppedBlur(el, Math.max(0, depth - 0.3) * STEP.blur);
        if (out) setStyle(skinOf(el), 'opacity', ramp(t, m.appearAt - 40, 200).toFixed(3));
        applySungWords(el, m, t);
        applyReaction(el, m, t);
      }
      // Things further back shrink towards the middle, so they need wider spacing to stay apart.
      // (Tall ones too: they lose more height than the gap.)
      above += (h * (1 + 0.05 * depth) + gap * (1 + 0.55 * depth)) * room + (typingH + gap) * dots;
      depth += room;
    }

    // ── The title is the first thing in the room: it waits in the middle, then recedes.
    const title = els.current.get('title');
    if (title) {
      const h = height('title');
      const back = from === 0 ? depth : 9;
      const y = mix(-h / 2 - 4 * cqh, front - above - h - 2.5 * cqh, clamp(back));
      setTransform(title, transform({ x: '-50%', y, z: -back * STEP.z }, 1));
      const seen = mix(1, nearTop(y, -back * STEP.z), clamp(back * 2));
      setOpacity(title, smoothstep(0, 1400, t) * clamp(1 - back * 0.36) * seen);
      setSteppedBlur(title, back < 0.3 ? 0 : back * STEP.blur);
    }

    const dotsEl = els.current.get('typing');
    if (dotsEl) {
      const m = plan.messages.find((x) => x.id === structure.typingId);
      const at = m?.typingFrom ?? 0;
      const x = m ? -(5 + hash01(m.index, seed) * 6) : 0;
      // Its left edge is where the line's left edge will be.
      const w = m ? (sizes.current.get(m.id)?.w ?? 0) : 0;
      setTransform(
        dotsEl,
        `translate3d(calc(${x.toFixed(2)}cqw - ${(w / 2).toFixed(1)}px), ${(front - typingH).toFixed(1)}px, 0) scale(${(0.5 + 0.5 * enter(t, at + DOTS_MS, springs.pop)).toFixed(3)})`,
      );
      setOpacity(dotsEl, m ? ramp(t, at + DOTS_MS, 120) * (1 - ramp(t, m.appearAt - 90, 90)) : 0);
      applyTypingDots(dotsEl, t);
    }

    // ── The whole space leans in as the song lifts.
    setTransform(fieldRef.current, transform({ z: 110 * sectionLift(interpretation, t) }));

    // ── The light in the room leans toward whoever spoke last (cross-fading two fixed lights).
    const msgs = plan.messages;
    const last = structure.landed;
    const lastMsg = msgs[last];
    const prevSide = msgs[last - 1]?.side ?? null;
    const k = lastMsg ? enter(t, lastMsg.appearAt, springs.settle) : 0;
    const weight = (side: 'in' | 'out') =>
      (lastMsg?.side === side ? k : 0) + (prevSide === side ? 1 - k : 0);
    setStyle(glowInRef.current, 'opacity', (0.25 + 0.75 * weight('in')).toFixed(3));
    setStyle(glowOutRef.current, 'opacity', (0.25 + 0.75 * weight('out')).toFixed(3));

    // ── Out-of-focus motes drifting slowly upward through the depth of the room.
    const now = ambient.now();
    const kids = bokehRef.current?.children;
    if (kids) {
      for (let i = 0; i < kids.length; i++) {
        const b = bokeh[i]!;
        const pose = motePose(b, i, now);
        const node = kids[i] as HTMLElement;
        setTransform(node, `translate3d(${pose.x.toFixed(2)}cqw, ${pose.y.toFixed(2)}cqh, 0)`);
        setStyle(node, 'opacity', ((0.18 + 0.3 * (1 - b.depth)) * pose.k).toFixed(3));
      }
    }
  });

  return (
    <div className="msg-drift" data-testid="messages-drift">
      <div className="msg-drift__glow msg-drift__glow--in" ref={glowInRef} aria-hidden />
      <div className="msg-drift__glow msg-drift__glow--out" ref={glowOutRef} aria-hidden />
      <div className="msg-drift__bokeh" ref={bokehRef} aria-hidden>
        {bokeh.map((b, i) => (
          <i
            key={i}
            className={b.alt ? 'is-warm' : ''}
            style={{ width: b.size * (1 - b.depth * 0.6), height: b.size * (1 - b.depth * 0.6) }}
          />
        ))}
      </div>
      <Rig
        className="msg-drift__space"
        drift={{ rotX: 3, rotY: 0, ampY: 2.6, ampX: 1.2, ampLift: 8, phase: 1.7 }}
      >
        <div ref={fieldRef} className="msg-drift__field">
          <div className="drift-title" data-drift="title">
            <div className="drift-title__name">{track?.title ?? ''}</div>
            <div className="drift-title__artist caps">{track?.artists.join(', ') ?? ''}</div>
          </div>
          {shown.map((m) => (
            <div
              key={m.id}
              className={`drift-item side-${m.side}`}
              data-drift={m.id}
              style={{ visibility: 'hidden' }}
            >
              <Bubble m={m} />
            </div>
          ))}
          <div className="drift-item side-in" data-drift="typing" style={{ visibility: 'hidden' }}>
            <TypingBubble />
          </div>
        </div>
      </Rig>
    </div>
  );
}

const skinOf = (el: HTMLElement) => el.querySelector<HTMLElement>('.bubble__skin');
