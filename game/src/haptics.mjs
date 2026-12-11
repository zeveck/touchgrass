// src/haptics.mjs -- short vibrations where supported (GAME_DESIGN.md Juice):
// 8 ms at stroke start, 25 ms on a pet, 15 ms on a bite, 20 ms when a bug gets
// angry, 10 ms when stiff grass loosens. Off when the Settings say so.

import { getSettings } from './prefs.mjs';
import { padOn, rumble } from './input/gamepad.mjs';

export function vibrate(ms) {
  // On a controller, a little rumble for the rarer ones (a hello, a nip, a
  // move), never for strokes.
  if (padOn()) { if (ms > 10 && getSettings().haptics) rumble(ms * 7); return; }
  try {
    if (typeof navigator !== 'undefined' && navigator.vibrate && getSettings().haptics) navigator.vibrate(ms);
  } catch { /* not supported */ }
}
