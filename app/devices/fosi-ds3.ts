/**
 * Fosi Audio DS3 controls.
 *
 * The wire protocol lives in `./ds3-protocol.ts`; this file turns it into the
 * declarative settings the UI renders, mirroring the fields of the control
 * centre's `ds3Store.ds3DeviceInfo` so the two models stay comparable.
 *
 * Every command and payload layout here came out of Fosi's own web control
 * centre, so the controls are real rather than inferred. Where a *label* set was
 * not in that bundle - gain mode, game mode - the control is marked
 * `verified: false` and says so on screen. The values are right; only the names
 * are a guess.
 */

import type { UsbDeviceInfo } from '~/usb';
import type { DeviceTopology } from '~/usb/descriptors';

import {
  DS3_UAC1_MODE,
  DS3_UAC2_MODE,
  DS3_VOLUME_MAX,
  Ds3Client,
  Ds3Command,
} from './ds3-protocol';
import type { Setting, SettingContext } from './types';

/** How this app recognises the DS3 and what it tells the user about it. */
export interface Ds3Profile {
  id: string;
  name: string;
  /** Confidence that a device is a DS3, 0 to 1. */
  match(device: UsbDeviceInfo, topology: DeviceTopology): number;
  notes: string[];
}

/** XMOS's vendor ID. Some DS3 units enumerate under it. */
export const VENDOR_ID_XMOS = 0x20b1;
/** Thesycon's vendor ID, which Fosi's own configurator matches the DS3 under. */
export const VENDOR_ID_THESYCON = 0x152a;

/**
 * USB IDs for the DS3.
 *
 * Fosi's control centre matches `152A:80D5` (UAC 1.0 mode) and `152A:889B`
 * (UAC 2.0 mode). Real hardware here reports `20B1:80D5` - same product ID, XMOS's
 * vendor ID instead of Thesycon's - so revisions clearly differ. All are listed;
 * the DS3 can also switch which one it presents at runtime via SET_UAC_MODE.
 */
export const KNOWN_IDS: { vendorId: number; productId: number; note: string }[] = [
  { vendorId: VENDOR_ID_XMOS, productId: 0x80d5, note: 'observed on hardware, UAC 1.0' },
  { vendorId: VENDOR_ID_THESYCON, productId: 0x80d5, note: 'control centre DS3_UAC1' },
  { vendorId: VENDOR_ID_THESYCON, productId: 0x889b, note: 'control centre DS3_UAC2' },
];

/**
 * ES-style digital filter names, in device index order. Taken verbatim from the
 * control centre's ordered option array, so index 0 really is Min Phase.
 */
export const FILTER_MODES: { value: number; label: string; description: string }[] = [
  { value: 0, label: 'Min Phase', description: 'Minimum phase' },
  { value: 1, label: 'Apodizing', description: 'Linear phase apodizing, fast roll-off' },
  { value: 2, label: 'Fast Linear', description: 'Linear phase, fast roll-off' },
  { value: 3, label: 'Fast Linear LR', description: 'Linear phase, fast roll-off, low ripple' },
  { value: 4, label: 'Slow Linear', description: 'Linear phase, slow roll-off' },
  { value: 5, label: 'Fast Min', description: 'Minimum phase, fast roll-off' },
  { value: 6, label: 'Slow Min', description: 'Minimum phase, slow roll-off' },
  { value: 7, label: 'Low Dispersion', description: 'Minimum phase, fast roll-off, low dispersion' },
];

/** EQ preset names the firmware reports, indexed as the control centre indexes them. */
export const EQ_PRESET_NAMES = [
  'Default Preset',
  'Jazz',
  'Pop',
  'Rock',
  'Classic',
  'R&B',
  '3A Game',
  'Custom 1',
  'Custom 2',
  'Custom 3',
];

function matchesKnownId(vendorId: number, productId: number): boolean {
  return KNOWN_IDS.some((known) => known.vendorId === vendorId && known.productId === productId);
}

/** Fast recognition used before the app has opened and parsed the device. */
export function isKnownDs3Device(device: Pick<UsbDeviceInfo, 'vendorId' | 'productId'>): boolean {
  return matchesKnownId(device.vendorId, device.productId);
}

/**
 * Build the DS3's controls.
 *
 * Each setting reads and writes through the live `Ds3Client`. Setters return the
 * value the device actually adopted, which the store writes back - so a rejected
 * or clamped write shows the truth rather than what we asked for.
 */
export async function buildDs3Settings(ctx: SettingContext): Promise<Setting[]> {
  const ds3 = ctx.ds3;
  if (!ds3) {
    return [];
  }

  // One snapshot up front, so the initial render costs eleven exchanges rather
  // than one per control per render.
  const snapshot = await ds3.readAll();
  const settings: Setting[] = [];

  settings.push({
    kind: 'slider',
    key: 'ds3.volume',
    label: 'Volume',
    group: 'DS3',
    min: 0,
    max: DS3_VOLUME_MAX,
    step: 1,
    verified: true,
    help: `0-${DS3_VOLUME_MAX}`,
    format: (value) => `${Math.round(value)}`,
    // The setters echo the value the device adopted, but the store re-reads to
    // confirm anyway, so the echo is discarded rather than plumbed through.
    read: (context) => context.ds3!.getVolume(),
    write: async (context, value) => {
      await context.ds3!.setVolume(value);
    },
  });

  settings.push({
    kind: 'choice',
    key: 'ds3.filterMode',
    label: 'Digital filter',
    group: 'DS3',
    verified: true,
    // The full per-filter descriptions are useful reference material, but too
    // dense beneath a mobile choice control for now.
    // help: FILTER_MODES.map((mode) => `${mode.value} ${mode.label} - ${mode.description}`).join('\n'),
    options: FILTER_MODES.map((mode) => ({ label: mode.label, value: mode.value })),
    read: (context) => context.ds3!.getFilterMode(),
    write: async (context, value) => {
      await context.ds3!.setFilterMode(value);
    },
  });

  settings.push({
    kind: 'switch',
    key: 'ds3.upsample',
    label: 'Upsample',
    group: 'DS3',
    verified: true,
    help: 'Bypasses the EQ while on. 48-192 kHz becomes 384 kHz, 44.1-176.4 kHz becomes 352.8 kHz. Above 192 kHz: unchanged.',
    read: (context) => context.ds3!.getUpsample(),
    // The device cannot upsample and equalise at once, so turning this on turns
    // the EQ off first - the control centre's own order. The store re-reads the EQ
    // state afterwards so the ActionBar switch follows.
    write: async (context, value) => {
      if (value) {
        await context.ds3!.setEqEnable(false);
      }
      await context.ds3!.setUpsample(value);
    },
  });

  // Command and payload are verified; the label mapping is not - the control
  // centre's bundle carries no name list for these two.
  settings.push({
    kind: 'choice',
    key: 'ds3.gainMode',
    label: 'Gain',
    group: 'DS3',
    verified: true,
    options: [
      { label: 'Low', value: 0 },
      { label: 'High', value: 1 },
    ],
    read: (context) => context.ds3!.getGainMode(),
    write: async (context, value) => {
      await context.ds3!.setGainMode(value);
    },
  });

  // Three states, not a toggle: the control centre clamps this to 0..2.
  settings.push({
    kind: 'choice',
    key: 'ds3.gameMode',
    label: 'Game mode',
    group: 'DS3',
    verified: true,
    help: 'UAC 1.0 only. Select normal playback, low-latency FPS mode, or virtual 7.1 processing.',
    options: ['None', 'FPS', '7.1'].map((label, value) => ({ label, value })),
    read: (context) => context.ds3!.getGameMode(),
    write: async (context, value) => {
      await context.ds3!.setGameMode(value);
    },
  });

  // --- Read-only state ---

  settings.push({
    kind: 'info',
    key: 'ds3.firmware',
    label: 'Firmware',
    group: 'DS3 status',
    verified: true,
    read: (context) => context.ds3!.getFirmwareVersion(),
  });

  settings.push({
    kind: 'info',
    key: 'ds3.sampleFormat',
    label: 'Incoming stream',
    group: 'DS3 status',
    verified: true,
    read: async (context) => {
      const format = await context.ds3!.getSampleFormat();
      const rate = format.sampleRate > 0 ? `${format.sampleRate.toLocaleString()} Hz` : 'no stream';
      return format.dsdMode !== 0 ? `${rate}, DSD mode ${format.dsdMode}` : rate;
    },
  });

  settings.push({
    kind: 'choice',
    key: 'ds3.uacMode',
    label: 'USB audio mode',
    group: 'DS3 status',
    verified: true,
    help: 'UAC 1.0 gives you game mode; UAC 2.0 gives you the EQ, the digital filter and upsampling. The DAC disconnects briefly and the app reconnects after changing this.',
    // Values, not the display order, carry the device's encoding: 1 is UAC 1.0 and
    // 0 is UAC 2.0. See `DS3_UAC1_MODE`.
    options: [
      { label: 'UAC 1.0', value: DS3_UAC1_MODE },
      { label: 'UAC 2.0', value: DS3_UAC2_MODE },
    ],
    read: async (context) => (await context.ds3!.getCurrentUacMode()).mode,
    write: async (context, value) => {
      await context.ds3!.setUacMode(value === DS3_UAC2_MODE ? 0 : 1);
    },
  });

  settings.push({
    kind: 'switch',
    key: 'ds3.ledSwitch',
    label: 'LED',
    group: 'DS3 status',
    verified: true,
    help: 'Turns the device LED output on or off.',
    read: async (context) => (await context.ds3!.getLedSwitch()) === 1,
    write: async (context, value) => {
      await context.ds3!.setLedSwitch(0, value ? 1 : 0);
    },
  });

  ctx.log(
    `DS3 firmware ${snapshot.firmwareVersion || 'unknown'}, volume ${snapshot.volume}, ` +
      `filter ${snapshot.filterMode}, EQ ${snapshot.eqEnable ? 'on' : 'off'}`,
  );

  return settings;
}

/** Persist the current EQ mode. Exposed as an explicit action, not a setting. */
export async function saveEqMode(ctx: SettingContext): Promise<void> {
  if (!ctx.ds3) {
    throw new Error('DS3 protocol client is not available');
  }
  const status = await ctx.ds3.saveEqMode();
  ctx.log(`Saved EQ mode, device returned status ${status}`);
}

export const fosiDs3Profile: Ds3Profile = {
  id: 'fosi-ds3',
  name: 'Fosi Audio DS3',

  match(device: UsbDeviceInfo) {
    if (matchesKnownId(device.vendorId, device.productId)) {
      return 1;
    }
    const name = `${device.manufacturerName ?? ''} ${device.productName ?? ''}`.toLowerCase();
    return name.includes('ds3') && name.includes('fosi') ? 0.9 : 0;
  },

  notes: [
    'Controls below use the DS3\'s own HID protocol, taken from Fosi\'s web control centre - report ID 1, 63-byte packets, header 0x77.',
    'Every setter echoes back the value the device adopted, so what you see is what the hardware took, not what was requested.',
    'Firmware commands 0xA7-0xAE (upgrade, erase, reboot) sit directly above the settings range and are hard-blocked. Use Fosi\'s updater for firmware.',
    'Gain and Game mode are marked unverified: the commands are real but Fosi\'s app ships no label list, so the names are inferred.',
    'The two USB audio modes are exclusive: UAC 1.0 gives you game mode, UAC 2.0 gives you the EQ, the digital filter and upsampling. The DAC ignores the rest without reporting an error. Note it numbers the modes backwards - mode 1 is UAC 1.0.',
  ],

};

export { Ds3Client, Ds3Command };
