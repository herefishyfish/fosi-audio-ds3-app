import { ref } from 'nativescript-vue';
import type { Ref } from 'nativescript-vue';

/**
 * Release-style UI switch.
 *
 * Keep this as a source constant so a diagnostic build can expose the USB and
 * console tabs without maintaining a second layout.
 */
export const NO_DEBUG_MODE = true;

/**
 * Taps on the Home action bar that show or hide the diagnostic UI.
 *
 * The same trick as Android's build-number tap: there is no visible affordance,
 * because this is for getting a log out of an install that is already misbehaving,
 * not a feature. The gesture is symmetric - ten more taps put it away again - so
 * it works the same way whichever state `NO_DEBUG_MODE` starts it in.
 */
export const DEBUG_UNLOCK_TAPS = 10;

/** Taps more than this far apart start the count again. */
export const DEBUG_UNLOCK_WINDOW_MS = 2000;

const unlocked = ref(!NO_DEBUG_MODE);

/**
 * Whether the diagnostic UI (device list, USB topology, console) is shown.
 *
 * Reactive rather than a constant so a change takes effect on the spot; screens
 * should read this, not `NO_DEBUG_MODE`.
 */
export const debugMode = unlocked as Readonly<Ref<boolean>>;

/**
 * Show or hide the diagnostic UI.
 *
 * Not persisted: every launch starts from `NO_DEBUG_MODE` again, so a build that
 * ships with the release layout keeps it however the last session ended.
 */
export function toggleDebugMode(): void {
  unlocked.value = !unlocked.value;
}
