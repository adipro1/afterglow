/**
 * Song shape as motion: how "lifted" the music is at a moment, for slow camera moves that follow
 * the song's sections (a push-in for the chorus, a step back for the verse).
 */
import type { InterpretationPlan, SectionPlan } from '@shared/interpretation';
import { mix } from '@/animation/easing';
import { springs } from '@/animation/spring';
import { enter } from './timeline';

/** Start moving this long before the section, so the camera has arrived when the line lands. */
const LEAD_MS = 500;

/** 0 (the song's quietest section) … 1 (its loudest). 0.5 when the song has no dynamics. */
export function sectionLevel(plan: InterpretationPlan, s: SectionPlan): number {
  let lo = Infinity;
  let hi = -Infinity;
  for (const x of plan.sections) {
    lo = Math.min(lo, x.energy);
    hi = Math.max(hi, x.energy);
  }
  return hi - lo < 0.05 ? 0.5 : (s.energy - lo) / (hi - lo);
}

/** The level at song time t, moving between sections like a heavy camera. Pure and seek-safe. */
export function sectionLift(plan: InterpretationPlan | null, t: number): number {
  if (!plan?.sections.length) return 0;
  let i = plan.sections.length - 1;
  while (i > 0 && plan.sections[i]!.startMs - LEAD_MS > t) i--;
  const cur = sectionLevel(plan, plan.sections[i]!);
  if (i === 0) return cur;
  const prev = sectionLevel(plan, plan.sections[i - 1]!);
  return mix(prev, cur, enter(t, plan.sections[i]!.startMs - LEAD_MS, springs.camera));
}
