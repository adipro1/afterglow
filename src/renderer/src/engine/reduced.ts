/**
 * Reduced motion, decided in one place. When it is on, everything that springs into position is
 * simply there: `enter`/`presence` step instead of travelling, cameras and shakes hold still.
 * Fades stay, so lines still arrive gently — they just don't move.
 */
let reduced = false;

export const setReducedMotion = (on: boolean): void => {
  reduced = on;
};
export const isReducedMotion = (): boolean => reduced;
