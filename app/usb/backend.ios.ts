/**
 * iOS has no public API for arbitrary USB devices. `ExternalAccessory` only
 * reaches MFi-licensed hardware, and `IOKit`/`IOUSBHost` is unavailable to
 * sandboxed apps, so there is no way to send class or vendor control requests
 * to a USB DAC from an iOS app.
 *
 * The app therefore builds and runs on iOS but reports USB as unavailable
 * instead of silently doing nothing.
 */

import type { UsbBackend, UsbSession } from './types';
import { UsbError } from './types';

const REASON =
  'iOS does not let apps talk to arbitrary USB devices - only MFi accessories via ExternalAccessory. Run this app on Android with USB OTG to control the DAC.';

class UnsupportedUsbBackend implements UsbBackend {
  readonly available = false;
  readonly unavailableReason = REASON;

  listDevices() {
    return [];
  }

  hasPermission(): boolean {
    return false;
  }

  requestPermission(): Promise<boolean> {
    return Promise.resolve(false);
  }

  open(): UsbSession {
    throw new UsbError(REASON);
  }

  onAttach(): () => void {
    return () => undefined;
  }

  onDetach(): () => void {
    return () => undefined;
  }
}

export function createBackend(): UsbBackend {
  return new UnsupportedUsbBackend();
}
