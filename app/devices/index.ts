/**
 * Control assembly.
 *
 * This app targets the Fosi Audio DS3 and nothing else: its controls come from
 * the device's own HID protocol in `./ds3-protocol.ts`.
 */

import type { UsbDeviceInfo } from '~/usb';
import type { DeviceTopology } from '~/usb/descriptors';

import { buildDs3Settings, fosiDs3Profile } from './fosi-ds3';
import type { Setting, SettingContext } from './types';

/** True when this device is a DS3. */
export function isDs3(device: UsbDeviceInfo, topology: DeviceTopology): boolean {
  return fosiDs3Profile.match(device, topology) >= 0.9;
}

/**
 * Build the DS3's controls. Returns an empty list when the vendor protocol is
 * unavailable, which the UI reports rather than silently showing nothing.
 */
export async function buildSettings(ctx: SettingContext): Promise<Setting[]> {
  try {
    return await buildDs3Settings(ctx);
  } catch (error) {
    ctx.log(
      `Could not read the DS3's controls: ${error instanceof Error ? error.message : String(error)}`,
    );
    return [];
  }
}

export * from './types';
export { fosiDs3Profile };
