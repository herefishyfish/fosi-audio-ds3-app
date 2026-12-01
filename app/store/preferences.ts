/**
 * Preferences that outlive the process.
 *
 * Backed by `ApplicationSettings`, which is `SharedPreferences` on Android - a
 * synchronous key/value store. Reads happen once at import and are mirrored into a
 * reactive object, so screens bind to plain properties and nothing hits the
 * platform store during render.
 *
 * Deliberately not part of `usb-store.ts`: none of this describes a device, and it
 * must survive disconnect, demo mode and reconnection untouched.
 */

import { ApplicationSettings } from '@nativescript/core';
import { ref } from 'nativescript-vue';

/**
 * Notices the user can dismiss for good.
 *
 * These explain why a control is missing rather than reporting a fault, so they
 * are worth reading once and tiresome afterwards. Anything describing an actual
 * error stays undismissable.
 */
export const NOTICE = {
  /** What UAC 2.0 costs you: no game mode. Shown on the Control tab in UAC 2.0. */
  uac2Limited: 'uac2Limited',
  /** Its counterpart: what UAC 1.0 costs you - no digital filter, no upsampling. */
  uac1Limited: 'uac1Limited',
} as const;

export type NoticeId = (typeof NOTICE)[keyof typeof NOTICE];

/** Namespaced so these cannot collide with anything else in the store. */
function storageKey(id: NoticeId): string {
  return `fosi.notice.dismissed.${id}`;
}

function loadDismissed(): Record<NoticeId, boolean> {
  const state = {} as Record<NoticeId, boolean>;
  for (const id of Object.values(NOTICE)) {
    state[id] = ApplicationSettings.getBoolean(storageKey(id), false);
  }
  return state;
}

/**
 * Which notices have been dismissed. Read this in templates; write through
 * `dismissNotice` so the change is persisted rather than lost on next launch.
 */
export const dismissedNotices = ref(loadDismissed());

export function dismissNotice(id: NoticeId): void {
  dismissedNotices.value = { ...dismissedNotices.value, [id]: true };
  ApplicationSettings.setBoolean(storageKey(id), true);
}

/**
 * Bring every dismissed notice back.
 *
 * Dismissal is otherwise one-way and there is no settings screen to undo it from,
 * so this exists to be wired to one when there is.
 */
export function resetNotices(): void {
  const next = { ...dismissedNotices.value };
  for (const id of Object.values(NOTICE)) {
    next[id] = false;
    ApplicationSettings.setBoolean(storageKey(id), false);
  }
  dismissedNotices.value = next;
}
