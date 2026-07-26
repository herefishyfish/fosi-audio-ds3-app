/**
 * The settings model.
 *
 * A device's controls are described declaratively as a list of settings, each of
 * which knows how to read and write itself over USB. The UI renders whatever it
 * is given and never contains protocol knowledge, so adding a control is a
 * matter of adding a descriptor here or in a device profile.
 *
 * Reads and writes are synchronous because Android's `controlTransfer` is
 * blocking; the store wraps every call in error handling.
 */

import type { DeviceTopology } from '~/usb/descriptors';
import type { HidClient } from '~/usb/hid';
import type { UsbDeviceInfo, UsbSession } from '~/usb';
import type { Ds3Controller } from './ds3-protocol';

/** Everything a setting needs in order to talk to the device. */
export interface SettingContext {
  device: UsbDeviceInfo;
  /** Absent in demo mode, where no USB session exists. */
  session?: UsbSession;
  topology: DeviceTopology;
  /**
   * The DS3's vendor HID protocol - the only control path this app uses. Absent
   * when the HID interface could not be found or claimed. In demo mode this is the
   * in-memory fake from `./ds3-mock.ts`.
   */
  ds3?: Ds3Controller;
  /** One client per HID interface found, keyed by interface number. */
  hid: Map<number, HidClient>;
  /** Append a line to the on-screen transfer log. */
  log(message: string): void;
}

export type SettingKind = 'switch' | 'slider' | 'choice' | 'info';

interface SettingCommon {
  /** Unique within a device. Used as the reactive store key. */
  key: string;
  label: string;
  /** Group heading in the UI. */
  group: string;
  /** Optional explanation shown under the control. */
  help?: string;
  /**
   * True when this setting's value came from a documented, verified command.
   * False marks controls derived from assumptions - the UI says so.
   */
  verified?: boolean;
}

export interface SwitchSetting extends SettingCommon {
  kind: 'switch';
  read(ctx: SettingContext): boolean;
  write(ctx: SettingContext, value: boolean): void;
}

export interface SliderSetting extends SettingCommon {
  kind: 'slider';
  min: number;
  max: number;
  /** Smallest meaningful increment. The UI rounds to this. */
  step: number;
  unit?: string;
  /** Override the default `value + unit` display. */
  format?(value: number): string;
  read(ctx: SettingContext): number;
  write(ctx: SettingContext, value: number): void;
}

export interface ChoiceOption {
  label: string;
  value: number;
}

export interface ChoiceSetting extends SettingCommon {
  kind: 'choice';
  options: ChoiceOption[];
  read(ctx: SettingContext): number;
  write(ctx: SettingContext, value: number): void;
}

/** Read-only text, for things like the negotiated sample rate. */
export interface InfoSetting extends SettingCommon {
  kind: 'info';
  read(ctx: SettingContext): string;
}

export type Setting = SwitchSetting | SliderSetting | ChoiceSetting | InfoSetting;

export type SettingValue = boolean | number | string;

/**
 * A device profile: how to recognise a device, what to tell the user about it,
 * and any controls beyond the ones discovered generically from its descriptors.
 */
export interface DeviceProfile {
  id: string;
  name: string;

  /**
   * Confidence that this profile describes the device, 0 (no) to 1 (certain).
   * The highest scorer wins; the generic profile scores a floor value.
   */
  match(device: UsbDeviceInfo, topology: DeviceTopology): number;

  /** Shown at the top of the controls screen. Use these to be honest about gaps. */
  notes?: string[];

  /**
   * Controls specific to this device, appended after the generic audio-class
   * ones. Throwing here is caught and surfaced rather than crashing the screen.
   */
  extraSettings?(ctx: SettingContext): Setting[];
}
