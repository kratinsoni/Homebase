import { FadeInDown, FadeInUp, LinearTransition, ZoomIn } from "react-native-reanimated";

// One place for the app's motion, so it feels the same everywhere.
//
// The springs are close to critically damped (damping ratio ≈ 0.8):
// they still ease in naturally, but settle with almost no overshoot or wobble.
// damping ratio = damping / (2 * sqrt(stiffness * mass))

/** Entrances, layout changes, and state toggles. Ratio ≈ 0.84. */
export const spring = { damping: 26, stiffness: 240, mass: 1 } as const;

/** Press feedback: quick, and back to rest without a rebound. Ratio ≈ 0.73. */
export const pressSpring = { damping: 30, stiffness: 420, mass: 1 } as const;

/** Slide up a little and fade in. */
export const enterDown = (delay = 0) =>
  FadeInDown.delay(delay).springify().damping(spring.damping).stiffness(spring.stiffness).mass(spring.mass);

/** Slide down a little and fade in (for things at the top, like toasts). */
export const enterUp = (delay = 0) =>
  FadeInUp.delay(delay).springify().damping(spring.damping).stiffness(spring.stiffness).mass(spring.mass);

/** Grow in from small (for badges, checkmarks, floating buttons). */
export const popIn = (delay = 0) =>
  ZoomIn.delay(delay).springify().damping(spring.damping).stiffness(spring.stiffness).mass(spring.mass);

/** Items sliding into place when a list changes. */
export const layoutSpring = LinearTransition.springify()
  .damping(spring.damping)
  .stiffness(spring.stiffness)
  .mass(spring.mass);

/** Delay for the i-th item of a staggered list. Capped so long lists don't lag. */
export const stagger = (i: number, step = 45, base = 0) => base + Math.min(i, 10) * step;
