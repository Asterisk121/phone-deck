/** Short vibrations on touch (Settings › Screen › Vibrate on touch). Phones without a vibrator ignore them. */
let enabled = true;

export const canVibrate = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';

export function setHaptics(on: boolean) { enabled = on; }

/** a light tick for an ordinary press */
export function tick() { buzz(8); }

/** a stronger double pulse when a held, confirmed action (power, force quit…) goes through */
export function confirmed() { buzz([25, 50, 25]); }

function buzz(pattern: number | number[]) {
  if (!enabled || !canVibrate) return;
  try { navigator.vibrate(pattern); } catch { /* not allowed here */ }
}
