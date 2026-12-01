/**
 * Fosi Audio DS3 vendor protocol, over HID.
 *
 * PROVENANCE
 *
 * Extracted from Fosi's own web control centre (https://cc.fosiaudio.com, bundle
 * `assets/index-LsOpFct1.js`), which drives the DS3 over WebHID. These are the
 * commands and payload layouts that application actually sends, not guesses - the
 * command table is its `He` enum and the encodings come from its packet builder
 * and its input-report parser.
 *
 * WIRE FORMAT
 *
 *   HID report ID 1, 63-byte reports.
 *
 *   byte 0      0x77          sync / header
 *   byte 1      command       see `Ds3Command`
 *   byte 2..62  payload       command-specific, zero padded
 *
 * A reply has the same shape: header 0x77 at byte 0, the command echoed at byte
 * 1, payload from byte 2. Writes are output reports; replies are read back as
 * feature reports on the same report ID.
 *
 * FIRMWARE HAZARD
 *
 * The device's OTA commands live at 0xA7-0xAE on this same report, immediately
 * above `GET_FIRMWARE_VERSION` (0xA6): upgrade start/data/end/abort/erase and
 * device reboot. An off-by-one in a command byte is enough to start an erase, so
 * `assertSafeCommand()` rejects that range and `sendCommand()` calls it on every
 * write. Do not remove that guard to "explore" - use Fosi's own updater if you
 * genuinely want to flash firmware.
 */

import { toHex } from '~/usb/bytes';
import { CLASS_HID } from '~/usb/constants';
import type { DeviceTopology, HidInterface } from '~/usb/descriptors';
import { HidClient, summariseReportDescriptor } from '~/usb/hid';
import type { UsbDeviceInfo, UsbSession } from '~/usb/types';
import { UsbError } from '~/usb/types';

/** Sync byte every packet starts with, in both directions. */
export const DS3_HEADER = 0x77;
/** The report ID the DS3 uses for its vendor protocol. */
export const DS3_REPORT_ID = 1;
/** Total report length including header and command bytes. */
export const DS3_REPORT_LENGTH = 63;
/** Index of the first payload byte. */
export const DS3_PAYLOAD_OFFSET = 2;
/**
 * PEQ bands per mode.
 *
 * Not a single number. From the control centre:
 *
 *   getEqBandCount() { return checkFirmwareVersion('1.4.15') ? 32 : 8 }
 *   const isCustom = modeIndex >= eqModeCount.predefined;
 *   const bands    = isCustom ? getEqBandCount() : 8;
 *
 * So factory presets always have 8 bands, while custom presets have 32 on
 * firmware 1.4.15 or newer. Reading only 8 of a 32-band custom preset leaves the
 * other 24 invisible - and they still affect the sound, so the curve on screen
 * stops matching what you hear.
 */
export const DS3_EQ_BAND_COUNT = 8;
/** Bands a custom preset has on new enough firmware. */
export const DS3_EQ_BAND_COUNT_EXTENDED = 32;
/** First firmware that gives custom presets the extended band count. */
export const DS3_EXTENDED_BANDS_MIN_FIRMWARE = '1.4.15';

/** Bands a given mode has, given the preset split and the firmware version. */
export function eqBandCountForMode(
  mode: number,
  predefinedCount: number,
  firmwareVersion: string | undefined,
): number {
  const isCustom = mode >= predefinedCount;
  if (!isCustom) {
    return DS3_EQ_BAND_COUNT;
  }
  return firmwareAtLeast(firmwareVersion, DS3_EXTENDED_BANDS_MIN_FIRMWARE)
    ? DS3_EQ_BAND_COUNT_EXTENDED
    : DS3_EQ_BAND_COUNT;
}

/**
 * Value ranges the firmware accepts, from the control centre's `Eo`. Writes
 * outside these are clamped rather than sent, since the device rejects the whole
 * packet on an out-of-range field.
 */
export const DS3_BAND_LIMITS = {
  centerFreq: { min: 20, max: 20000 },
  gain: { min: -30, max: 30 },
  q: { min: 0.1, max: 20 },
} as const;

/**
 * Default centre frequencies a reset restores, keyed by band count.
 *
 * Verbatim from the control centre's `resetEqModeToDefaultFreqs`. The 32-band
 * list really does end on 20000 twice - that is what the source contains, and
 * trimming it would leave the last band unwritten.
 */
export const DS3_DEFAULT_BAND_FREQUENCIES: Record<number, number[]> = {
  8: [32, 64, 125, 250, 500, 1000, 2000, 4000],
  32: [
    20, 25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250,
    1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000, 20000, 20000,
  ],
};

/** What a reset writes into every band alongside its default frequency. */
export const DS3_DEFAULT_BAND = {
  /** 2 is Peaking. */
  filterType: 2,
  gain: 0,
  q: 0.71,
  bandwidth: 1,
} as const;

/**
 * USB audio mode indices, as the device reports and accepts them.
 *
 * Counter-intuitively **0 is UAC 2.0 and 1 is UAC 1.0**. Straight from the control
 * centre, which labels the value it holds:
 *
 *   currentUacMode === 1 ? "UAC 1.0" : currentUacMode === 0 ? "UAC 2.0" : ""
 *
 * and corroborated by its switch dialog: "Switching to {label} requires
 * reconnecting the device" is raised with the *target* label, picked as
 * `currentUacMode === 1 ? "UAC2.0" : "UAC1.0"`.
 *
 * Having these the wrong way round inverted every gate below - it put game mode in
 * the one mode where the DAC ignores it, and hid the EQ from a mode that supports
 * it. Do not "correct" them to the intuitive order.
 */
export const DS3_UAC2_MODE = 0;
export const DS3_UAC1_MODE = 1;

/**
 * Availability gates, taken from the control centre's DS3 view.
 *
 * Its render function shows the filter control only when `currentUacMode === 0`
 * and passes `showUpsampleSwitch = currentUacMode === 0 && firmware >= 1.4.9` -
 * both **UAC 2.0**, per the mapping above. The game-mode selector is the converse,
 * rendered behind `currentUacMode === 1`, i.e. **UAC 1.0**, which is what Fosi's
 * own documentation says.
 *
 * The EQ is the exception the bundle gets wrong. Its EQ component is rendered with
 * no mode condition, but on hardware the DS3 applies no EQ at all in UAC 1.0 - it
 * accepts every command and changes nothing audible. Reproduced in Fosi's own web
 * control centre, so this is the device, not either app. The EQ is treated as
 * **UAC 2.0** here despite what the bundle implies.
 *
 * So the split is: UAC 1.0 gives you game mode, UAC 2.0 gives you everything else.
 *
 * Every one of these controls exists in the protocol regardless; the device simply
 * ignores writes its current mode does not honour, without reporting an error.
 * That silence is why each of these had to be found the hard way.
 */
/** Minimum firmware that exposes the upsample switch. */
export const DS3_UPSAMPLE_MIN_FIRMWARE = '1.4.9';

/**
 * True when `current` is at least `required`, comparing dotted numeric versions.
 * Mirrors the control centre's `checkFirmwareVersion`, including its behaviour of
 * treating an unknown version as "not new enough".
 */
export function firmwareAtLeast(current: string | undefined, required: string): boolean {
  if (!current) {
    return false;
  }

  const parse = (value: string) => {
    const parts = value.split('.').map((part) => parseInt(part, 10));
    return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
  };

  const [major, minor, patch] = parse(current);
  const [reqMajor, reqMinor, reqPatch] = parse(required);

  if (major !== reqMajor) return major > reqMajor;
  if (minor !== reqMinor) return minor > reqMinor;
  return patch >= reqPatch;
}

/** Volume range. The control centre clamps to this and warns above 50. */
export const DS3_VOLUME_MAX = 60;
/** Pre-gain is attenuation only. */
export const DS3_PRE_GAIN_MIN = -50;
/** Game mode has three states. */
export const DS3_GAME_MODE_MAX = 2;
/** Passed as the mode byte to GET_EQ_MODE to mean "the current mode". */
export const DS3_EQ_MODE_CURRENT = 0xff;

/** PEQ filter types, in device index order, from the control centre's label set. */
export const DS3_FILTER_TYPES = [
  'Bypass',
  'All Pass',
  'Peaking',
  'Low Pass',
  'High Pass',
  'Band Pass',
  'Band Stop',
  'Notch',
  'Constant Q',
  'Low Shelf',
  'High Shelf',
] as const;

/**
 * DS3 command bytes. Verbatim from the control centre's `He` enum.
 *
 * Gaps (130-137, 143, 153) are commands the DS3 firmware does not implement or
 * the web app never sends; they are left out rather than guessed at.
 */
export const Ds3Command = {
  SET_UPSAMPLE: 0x80,
  GET_UPSAMPLE: 0x81,
  SET_EQ_MODE: 0x8a,
  GET_EQ_MODE: 0x8b,
  SET_MODE_GAIN_AND_NAME: 0x8c,
  SET_EQ_PARAMS: 0x8d,
  GET_EQ_PARAMS: 0x8e,
  RESET_EQ_PARAMS: 0x90,
  GET_EQ_MODE_COUNT: 0x91,
  SET_AND_SAVE_EQ_MODE: 0x92,
  SET_VOLUME: 0x93,
  GET_VOLUME: 0x94,
  GET_LED_INFO: 0x95,
  SET_LED_SWITCH: 0x96,
  GET_LED_SWITCH: 0x97,
  GET_LED_STATUS: 0x98,
  GET_UAC_MODE_INFO: 0x9a,
  SET_UAC_MODE: 0x9b,
  GET_CURRENT_UAC_MODE: 0x9c,
  SET_EQ_ENABLE: 0x9d,
  GET_EQ_ENABLE: 0x9e,
  GET_SAMPLE_FORMAT: 0x9f,
  SET_GAIN_MODE: 0xa0,
  GET_GAIN_MODE: 0xa1,
  SET_FILTER_MODE: 0xa2,
  GET_FILTER_MODE: 0xa3,
  SET_GAME_MODE: 0xa4,
  GET_GAME_MODE: 0xa5,
  GET_FIRMWARE_VERSION: 0xa6,
} as const;

export type Ds3CommandValue = (typeof Ds3Command)[keyof typeof Ds3Command];

/**
 * Firmware-upgrade and reboot commands. The entire range is blocked from the
 * generic send API; reboot is exposed only through the dedicated reboot method.
 */
export const DS3_UNSAFE_COMMANDS: Record<number, string> = {
  0xa7: 'FIRMWARE_UPGRADE_START',
  0xa8: 'FIRMWARE_UPGRADE_DATA',
  0xa9: 'FIRMWARE_UPGRADE_END',
  0xaa: 'FIRMWARE_UPGRADE_STATUS',
  0xab: 'FIRMWARE_UPGRADE_ABORT',
  0xac: 'FIRMWARE_UPGRADE_ERASE',
  0xae: 'DEVICE_REBOOT',
};

const DS3_DEVICE_REBOOT_COMMAND = 0xae;

/** Inclusive firmware-management range blocked from the generic send API. */
export const DS3_UNSAFE_RANGE = { min: 0xa7, max: 0xae };

export function isUnsafeCommand(command: number): boolean {
  return command >= DS3_UNSAFE_RANGE.min && command <= DS3_UNSAFE_RANGE.max;
}

/** Throw if `command` is in the firmware-management range. */
export function assertSafeCommand(command: number): void {
  if (isUnsafeCommand(command)) {
    const name = DS3_UNSAFE_COMMANDS[command] ?? 'reserved OTA command';
    throw new UsbError(
      `Refusing DS3 command 0x${command.toString(16).toUpperCase()} (${name}). ` +
        'That range is restricted to dedicated firmware-management operations.',
    );
  }
}

/**
 * Device state, mirroring the control centre's `ds3Store.ds3DeviceInfo` so the
 * two stay comparable field for field.
 */
export interface Ds3EqBand {
  bandIndex: number;
  filterType: number;
  centerFreq: number;
  bandwidth: number;
  gain: number;
  mode?: number;
  q?: number;
}

export type EqBand = Ds3EqBand & { q?: number };

export interface Ds3EqMode {
  index: number;
  gain: number;
  name: string;
  bandList: Ds3EqBand[];
}

export interface Ds3Led {
  index: number;
  name: string;
  status: number;
}

export interface Ds3LedStatus {
  index: number;
  r: number;
  g: number;
  b: number;
  status: number;
  color: string;
}

export interface Ds3DeviceInfo {
  currentUacMode: number;
  currentUacModeName: string;
  currentEqModeIndex: number;
  eqEnable: boolean;
  eqModeInfo: Ds3EqMode[];
  eqModeCount: { total: number; predefined: number };
  volume: number;
  leds: Ds3Led[];
  ledSwitch: number;
  gainMode: number;
  filterMode: number;
  gameMode: number;
  dsdMode: number;
  sampleRate: number;
  upsampleEnable: boolean;
  firmwareVersion: string;
}

export function emptyDs3DeviceInfo(): Ds3DeviceInfo {
  return {
    currentUacMode: 0,
    currentUacModeName: '',
    currentEqModeIndex: 0,
    eqEnable: false,
    eqModeInfo: [],
    eqModeCount: { total: 0, predefined: 0 },
    volume: 0,
    leds: [],
    ledSwitch: 0,
    gainMode: 0,
    filterMode: 0,
    gameMode: 0,
    dsdMode: 0,
    sampleRate: 0,
    upsampleEnable: false,
    firmwareVersion: '',
  };
}

/**
 * The surface the UI talks to.
 *
 * Derived from `Ds3Client` with `Pick` rather than written out by hand, so the
 * real client and the demo-mode fake in `./ds3-mock.ts` cannot drift apart: add a
 * method to the client, add its name here, and the mock stops compiling until it
 * implements it too.
 */
export type Ds3Controller = Pick<
  Ds3Client,
  | 'claim'
  | 'release'
  | 'send'
  | 'receive'
  | 'getVolume'
  | 'setVolume'
  | 'getGainMode'
  | 'setGainMode'
  | 'getFilterMode'
  | 'setFilterMode'
  | 'getGameMode'
  | 'setGameMode'
  | 'getUpsample'
  | 'setUpsample'
  | 'getEqEnable'
  | 'setEqEnable'
  | 'getEqModeCount'
  | 'getEqMode'
  | 'setEqMode'
  | 'saveEqMode'
  | 'getEqBand'
  | 'setEqBand'
  | 'getEqBands'
  | 'resetEqBands'
  | 'resetEqBandsToDefaults'
  | 'setModeGainAndName'
  | 'getSampleFormat'
  | 'getFirmwareVersion'
  | 'getLedStatus'
  | 'getLedSwitch'
  | 'setLedSwitch'
  | 'getCurrentUacMode'
  | 'setUacMode'
  | 'reboot'
  | 'readAll'
>;

/**
 * The same surface, as the UI actually sees it: every call a Promise.
 *
 * The protocol runs on a worker (see `~/workers/usb-worker.ts`), so nothing above
 * this file gets a synchronous answer. Derived from `Ds3Controller` rather than
 * written out, for the same reason `Ds3Controller` is derived from `Ds3Client` -
 * one list of method names, no drift.
 *
 * `send` is the exception: its payload-filling callback cannot cross a thread, so
 * the async form takes the bytes themselves.
 */
type Ds3ControllerSyncRest = Omit<Ds3Controller, 'send'>;

export type Ds3ControllerAsync = {
  [K in keyof Ds3ControllerSyncRest]: Ds3ControllerSyncRest[K] extends (...args: infer A) => infer R
    ? (...args: A) => Promise<R>
    : Ds3ControllerSyncRest[K];
} & {
  send(command: number, payload?: Uint8Array): Promise<void>;
};

/**
 * Wrap a synchronous controller so it satisfies the async surface.
 *
 * For demo mode, which has no worker and no USB: `MockDs3Client` stays synchronous
 * and in-process, and this makes it look like the real thing to the store. Written
 * as a proxy rather than 30 hand-written wrappers so it cannot fall behind
 * `Ds3Controller` either.
 */
class PromisifiedDs3Controller implements Ds3ControllerAsync {
  constructor(private readonly controller: Ds3Controller) {}

  private wrap<T>(fn: () => T): Promise<T> {
    try {
      return Promise.resolve(fn());
    } catch (error) {
      return Promise.reject(error);
    }
  }

  claim() { return this.wrap(() => this.controller.claim()); }
  release() { return this.wrap(() => this.controller.release()); }
  send(command: number, payload?: Uint8Array) {
    return this.wrap(() => {
      this.controller.send(
        command,
        payload ? (buffer) => buffer.set(payload.subarray(0, buffer.length)) : undefined,
      );
    });
  }
  receive(expectedCommand?: number) { return this.wrap(() => this.controller.receive(expectedCommand)); }
  getVolume() { return this.wrap(() => this.controller.getVolume()); }
  setVolume(level: number) { return this.wrap(() => this.controller.setVolume(level)); }
  getGainMode() { return this.wrap(() => this.controller.getGainMode()); }
  setGainMode(mode: number) { return this.wrap(() => this.controller.setGainMode(mode)); }
  getFilterMode() { return this.wrap(() => this.controller.getFilterMode()); }
  setFilterMode(mode: number) { return this.wrap(() => this.controller.setFilterMode(mode)); }
  getGameMode() { return this.wrap(() => this.controller.getGameMode()); }
  setGameMode(mode: number) { return this.wrap(() => this.controller.setGameMode(mode)); }
  getUpsample() { return this.wrap(() => this.controller.getUpsample()); }
  setUpsample(enabled: boolean) { return this.wrap(() => this.controller.setUpsample(enabled)); }
  getEqEnable() { return this.wrap(() => this.controller.getEqEnable()); }
  setEqEnable(enabled: boolean) { return this.wrap(() => this.controller.setEqEnable(enabled)); }
  getEqModeCount() { return this.wrap(() => this.controller.getEqModeCount()); }
  getEqMode(modeIndex?: number) { return this.wrap(() => this.controller.getEqMode(modeIndex)); }
  setEqMode(modeIndex: number) { return this.wrap(() => this.controller.setEqMode(modeIndex)); }
  saveEqMode() { return this.wrap(() => this.controller.saveEqMode()); }
  getEqBand(modeIndex: number, bandIndex: number) { return this.wrap(() => this.controller.getEqBand(modeIndex, bandIndex)); }
  setEqBand(modeIndex: number, band: Parameters<Ds3Controller['setEqBand']>[1]) { return this.wrap(() => this.controller.setEqBand(modeIndex, band)); }
  getEqBands(modeIndex: number, count?: number) { return this.wrap(() => this.controller.getEqBands(modeIndex, count)); }
  resetEqBands(modeIndex: number) { return this.wrap(() => this.controller.resetEqBands(modeIndex)); }
  resetEqBandsToDefaults(modeIndex: number, count?: number) { return this.wrap(() => this.controller.resetEqBandsToDefaults(modeIndex, count)); }
  setModeGainAndName(modeIndex: number, gain: number, name: string) { return this.wrap(() => this.controller.setModeGainAndName(modeIndex, gain, name)); }
  getSampleFormat() { return this.wrap(() => this.controller.getSampleFormat()); }
  getFirmwareVersion() { return this.wrap(() => this.controller.getFirmwareVersion()); }
  getLedStatus(ledIndex?: number) { return this.wrap(() => this.controller.getLedStatus(ledIndex)); }
  getLedSwitch(ledIndex?: number) { return this.wrap(() => this.controller.getLedSwitch(ledIndex)); }
  setLedSwitch(ledIndex: number, status: number) { return this.wrap(() => this.controller.setLedSwitch(ledIndex, status)); }
  getCurrentUacMode() { return this.wrap(() => this.controller.getCurrentUacMode()); }
  setUacMode(mode: 0 | 1) { return this.wrap(() => this.controller.setUacMode(mode)); }
  reboot() { return this.wrap(() => this.controller.reboot()); }
  readAll() { return this.wrap(() => this.controller.readAll()); }
}

export function promisifyController(controller: Ds3Controller): Ds3ControllerAsync {
  return new PromisifiedDs3Controller(controller);
}

/** A decoded reply. `payload` is the bytes from offset 2 onwards. */
export interface Ds3Reply {
  command: number;
  payload: Uint8Array;
  /** The whole report, for logging. */
  raw: Uint8Array;
}

/**
 * The control centre decodes each version byte as two decimal digits packed into
 * nibbles, falling back to the raw value when either nibble is > 9.
 */
function decodeVersionByte(value: number): number {
  const high = (value >> 4) & 0x0f;
  const low = value & 0x0f;
  return high <= 9 && low <= 9 ? high * 10 + low : value;
}

function decodeCString(bytes: Uint8Array): string {
  const chars: string[] = [];
  for (const byte of bytes) {
    if (byte === 0) {
      break;
    }
    chars.push(String.fromCharCode(byte));
  }
  return chars.join('').trim();
}

/**
 * Pick the HID interface carrying the vendor protocol: the one whose report
 * descriptor declares report ID 1 with reports big enough for a 63-byte packet.
 * Falls back to the first HID interface when the descriptor cannot be read.
 */
export function findDs3HidInterface(
  session: UsbSession,
  topology: DeviceTopology,
  log?: (message: string) => void,
): HidInterface | undefined {
  /**
   * Trust Android's interface class over our descriptor walk.
   *
   * Hard-won: picking the interface number out of the raw descriptors landed on a
   * UAC AudioStreaming interface whose alternate setting 0 has no endpoints, so
   * every write fell back to SET_REPORT on endpoint zero and the DAC stalled all
   * of them. Android reports `interfaceClass` reliably, so filter on HID class and
   * require real endpoints, preferring one with an interrupt OUT - that is the
   * endpoint WebHID's `sendReport` uses, and what the DS3 expects.
   */
  const hidByClass = session.device.interfaces.filter(
    (iface) => iface.interfaceClass === CLASS_HID && iface.endpoints.length > 0,
  );

  const withInterruptOut = hidByClass.find((iface) =>
    iface.endpoints.some((endpoint) => endpoint.direction === 'out' && endpoint.type === 'interrupt'),
  );

  const chosen = withInterruptOut ?? hidByClass[0];
  if (chosen) {
    // Carry over the report descriptor length when our parse agrees on the number.
    const parsed = topology.hidInterfaces.find(
      (candidate) => candidate.interfaceNumber === chosen.id,
    );
    log?.(
      `Using HID interface ${chosen.id} (Android reports class 0x03 with ${chosen.endpoints.length} endpoints` +
        `${withInterruptOut ? ', including an interrupt OUT' : ', no interrupt OUT'})`,
    );
    return (
      parsed ?? {
        interfaceNumber: chosen.id,
        hidVersion: 'unknown',
        reportDescriptorLength: 0,
      }
    );
  }

  log?.(
    'Android reported no HID-class interface with endpoints; falling back to the descriptor walk.',
  );

  const candidates = topology.hidInterfaces;
  if (candidates.length === 0) {
    return undefined;
  }

  for (const candidate of candidates) {
    if (candidate.reportDescriptorLength === 0) {
      continue;
    }
    try {
      const client = new HidClient(session, candidate.interfaceNumber, session.device);
      const descriptor = client.reportDescriptor(candidate.reportDescriptorLength);
      const match = summariseReportDescriptor(descriptor).find(
        (report) =>
          report.reportId === DS3_REPORT_ID &&
          Math.max(report.outputBytes, report.featureBytes) >= DS3_REPORT_LENGTH - 1,
      );
      if (match) {
        return candidate;
      }
    } catch (error) {
      log?.(
        `Could not read the report descriptor of HID interface ${candidate.interfaceNumber}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  log?.(
    `No HID interface advertised report ${DS3_REPORT_ID} at ${DS3_REPORT_LENGTH} bytes; ` +
      `falling back to interface ${candidates[0].interfaceNumber}.`,
  );
  return candidates[0];
}

/** How output reports reach the device. */
export type Ds3WriteTransport =
  | 'interrupt'
  | 'output-report'
  | 'output-report-no-id'
  | 'feature-report'
  | 'feature-report-no-id';

const TRANSPORT_NAMES: Record<Ds3WriteTransport, string> = {
  interrupt: 'the interrupt OUT endpoint',
  'output-report': 'SET_REPORT(output)',
  'output-report-no-id': 'SET_REPORT(output) without the report-ID prefix',
  'feature-report': 'SET_REPORT(feature)',
  'feature-report-no-id': 'SET_REPORT(feature) without the report-ID prefix',
};

/**
 * Talks the DS3 vendor protocol.
 *
 * Write transport is discovered rather than assumed. Fosi's control centre uses
 * WebHID `sendReport`, which delivers output reports on the **interrupt OUT
 * endpoint** when the interface has one - and plenty of HID firmware answers
 * SET_REPORT on the control pipe with a STALL. So `send()` tries the interrupt
 * endpoint first, falls back to SET_REPORT(output) and then SET_REPORT(feature),
 * and remembers whichever worked.
 *
 * Replies are read with GET_REPORT(feature), matching the control centre's
 * `receiveFeatureReport`.
 */
export class Ds3Client {
  private hid: HidClient;
  private device: UsbDeviceInfo;
  /** Set once a write succeeds, so later writes skip the failing paths. */
  private transport?: Ds3WriteTransport;

  constructor(
    session: UsbSession,
    readonly interfaceNumber: number,
    private log: (message: string) => void = () => undefined,
  ) {
    this.device = session.device;
    this.hid = new HidClient(session, interfaceNumber, session.device);
    this.log(`DS3 HID interface ${interfaceNumber}: ${this.describeEndpoints()}`);
  }

  /** Endpoint inventory for the chosen interface. The first thing to check when writes fail. */
  describeEndpoints(): string {
    const iface = this.device.interfaces.find(
      (candidate) => candidate.id === this.interfaceNumber,
    );
    if (!iface) {
      return `interface ${this.interfaceNumber} is not in the active configuration`;
    }
    if (iface.endpoints.length === 0) {
      return 'no endpoints reported - writes must use endpoint zero';
    }
    return iface.endpoints
      .map(
        (endpoint) =>
          `${endpoint.direction.toUpperCase()} ${endpoint.type} 0x${endpoint.address
            .toString(16)
            .toUpperCase()} (${endpoint.maxPacketSize}B)`,
      )
      .join(', ');
  }

  /** Which transport writes are currently using, once known. */
  get writeTransport(): Ds3WriteTransport | undefined {
    return this.transport;
  }

  claim(): boolean {
    return this.hid.claim(true);
  }

  release(): void {
    this.hid.release();
  }

  /** Build a 63-byte packet. `fill` writes the payload from offset 2. */
  private packet(command: number, fill?: (payload: Uint8Array) => void): Uint8Array {
    const packet = new Uint8Array(DS3_REPORT_LENGTH);
    packet[0] = DS3_HEADER;
    packet[1] = command & 0xff;
    if (fill) {
      fill(packet.subarray(DS3_PAYLOAD_OFFSET));
    }
    return packet;
  }

  /** Write one packet over a specific transport. Throws if that transport rejects it. */
  private write(transport: Ds3WriteTransport, packet: Uint8Array): void {
    if (transport === 'interrupt') {
      // Numbered reports carry the report ID as the first byte on the wire.
      const framed = new Uint8Array(packet.length + 1);
      framed[0] = DS3_REPORT_ID;
      framed.set(packet, 1);
      this.hid.writeInterrupt(framed);
      return;
    }

    const kind = transport.startsWith('output') ? 'output' : 'feature';
    const prependReportId = !transport.endsWith('-no-id');
    this.hid.setReport(kind, DS3_REPORT_ID, packet, { prependReportId });
  }

  /** Transports to attempt, most-likely first. Narrows to one once something works. */
  private candidateTransports(): Ds3WriteTransport[] {
    if (this.transport) {
      return [this.transport];
    }

    const order: Ds3WriteTransport[] = [];
    if (this.hid.interruptOut !== undefined) {
      order.push('interrupt');
    }
    order.push('output-report', 'output-report-no-id', 'feature-report', 'feature-report-no-id');
    return order;
  }

  private sendPacket(command: number, fill?: (payload: Uint8Array) => void): void {
    const packet = this.packet(command, fill);

    const failures: string[] = [];
    for (const transport of this.candidateTransports()) {
      try {
        this.write(transport, packet);
        if (this.transport !== transport) {
          this.transport = transport;
          this.log(`DS3 writes are going over ${TRANSPORT_NAMES[transport]}`);
        }
        return;
      } catch (error) {
        failures.push(
          `${TRANSPORT_NAMES[transport]}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    throw new UsbError(
      `The DS3 rejected command 0x${command.toString(16).toUpperCase()} on every transport. ` +
      `Interface ${this.interfaceNumber} has ${this.describeEndpoints()}. Tried - ${failures.join('; ')}`,
    );
  }

  /**
   * Send a command. Returns nothing - call `receive()` for the reply, which is
   * how the protocol works: every setter echoes its command back with the value
   * the device actually adopted.
   */
  send(command: number, fill?: (payload: Uint8Array) => void): void {
    assertSafeCommand(command);
    this.sendPacket(command, fill);
  }

  /**
   * Read one reply. Tolerates devices that echo the report ID as the first byte
   * of a GET_REPORT response as well as those that do not.
   */
  receive(expectedCommand?: number): Ds3Reply {
    const raw = this.hid.getReport('feature', DS3_REPORT_ID, DS3_REPORT_LENGTH);

    let body = raw;
    if (body[0] !== DS3_HEADER && body[1] === DS3_HEADER) {
      // Report ID echoed in byte 0.
      body = body.subarray(1);
    }

    if (body[0] !== DS3_HEADER) {
      throw new UsbError(
        `DS3 reply had header 0x${(body[0] ?? 0).toString(16)}, expected 0x77 [${toHex(raw.subarray(0, 8))}]`,
      );
    }

    const command = body[1];
    if (expectedCommand !== undefined && command !== expectedCommand) {
      throw new UsbError(
        `DS3 replied to command 0x${command.toString(16).toUpperCase()}, expected 0x${expectedCommand
          .toString(16)
          .toUpperCase()}`,
      );
    }

    return { command, payload: body.subarray(DS3_PAYLOAD_OFFSET), raw };
  }

  /** Send, then read the echoed reply. The normal request/response pair. */
  private exchange(command: number, fill?: (payload: Uint8Array) => void): Ds3Reply {
    this.send(command, fill);
    return this.receive(command);
  }

  // --- Scalar settings. Each setter echoes the adopted value in payload[0]. ---

  getVolume(): number {
    return this.exchange(Ds3Command.GET_VOLUME).payload[0];
  }

  /** Volume is 0-60; the control centre clamps to that and warns above 50. */
  setVolume(volume: number): number {
    const clamped = Math.max(0, Math.min(DS3_VOLUME_MAX, Math.round(volume)));
    return this.exchange(Ds3Command.SET_VOLUME, (p) => {
      p[0] = clamped;
    }).payload[0];
  }

  getGainMode(): number {
    return this.exchange(Ds3Command.GET_GAIN_MODE).payload[0];
  }

  /** Two states: the control centre coerces with `e ? 1 : 0`. */
  setGainMode(mode: number): number {
    return this.exchange(Ds3Command.SET_GAIN_MODE, (p) => {
      p[0] = mode ? 1 : 0;
    }).payload[0];
  }

  getFilterMode(): number {
    return this.exchange(Ds3Command.GET_FILTER_MODE).payload[0];
  }

  setFilterMode(mode: number): number {
    return this.exchange(Ds3Command.SET_FILTER_MODE, (p) => {
      p[0] = Math.max(0, Math.min(8, Math.floor(mode)));
    }).payload[0];
  }

  getGameMode(): number {
    return this.exchange(Ds3Command.GET_GAME_MODE).payload[0];
  }

  /** Three modes (0-2), per the control centre's clamp - not a boolean. */
  setGameMode(mode: number): number {
    return this.exchange(Ds3Command.SET_GAME_MODE, (p) => {
      p[0] = Math.max(0, Math.min(DS3_GAME_MODE_MAX, Math.floor(mode)));
    }).payload[0];
  }

  getUpsample(): boolean {
    return this.exchange(Ds3Command.GET_UPSAMPLE).payload[0] === 1;
  }

  setUpsample(enabled: boolean): boolean {
    return (
      this.exchange(Ds3Command.SET_UPSAMPLE, (p) => {
        p[0] = enabled ? 1 : 0;
      }).payload[0] === 1
    );
  }

  /** GET_EQ_ENABLE replies with [enable, mode]. */
  getEqEnable(): { enabled: boolean; mode: number } {
    const payload = this.exchange(Ds3Command.GET_EQ_ENABLE).payload;
    return { enabled: payload[0] === 1, mode: payload[1] };
  }

  /** SET_EQ_ENABLE replies with [status, enable, mode] - note the extra byte. */
  setEqEnable(enabled: boolean): { status: number; enabled: boolean; mode: number } {
    const payload = this.exchange(Ds3Command.SET_EQ_ENABLE, (p) => {
      p[0] = enabled ? 1 : 0;
    }).payload;
    return { status: payload[0], enabled: payload[1] === 1, mode: payload[2] };
  }

  getEqModeCount(): { total: number; predefined: number } {
    const payload = this.exchange(Ds3Command.GET_EQ_MODE_COUNT).payload;
    return { total: payload[0], predefined: payload[1] };
  }

  /**
   * GET_EQ_MODE replies with [modeIndex, int32 LE gain, 16-byte name].
   *
   * Payload byte 0 selects which mode to read: 0xFF means "whichever is current",
   * which is how the control centre asks. Passing an index reads that mode without
   * switching to it.
   */
  getEqMode(mode: number = DS3_EQ_MODE_CURRENT): { index: number; gain: number; name: string } {
    const payload = this.exchange(Ds3Command.GET_EQ_MODE, (p) => {
      p[0] = mode & 0xff;
    }).payload;
    const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
    return {
      index: payload[0],
      gain: view.getInt32(1, true),
      name: decodeCString(payload.subarray(5, 21)),
    };
  }

  setEqMode(index: number): number {
    return this.exchange(Ds3Command.SET_EQ_MODE, (p) => {
      p[0] = index & 0xff;
    }).payload[0];
  }

  /** Persist the current EQ mode to the device. */
  saveEqMode(): number {
    return this.exchange(Ds3Command.SET_AND_SAVE_EQ_MODE).payload[0];
  }

  /**
   * One PEQ band.
   *
   * Payload layout, verified against the control centre's parser:
   *   [0] mode, [1] bandIndex, [2] filterType,
   *   float32 LE centreFreq @3, q @7, bandwidth @11, gain @15
   */
  private decodeBand(payload: Uint8Array): Ds3EqBand & { mode: number; q: number } {
    const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
    return {
      mode: payload[0],
      bandIndex: payload[1],
      filterType: payload[2],
      centerFreq: view.getFloat32(3, true),
      q: view.getFloat32(7, true),
      bandwidth: view.getFloat32(11, true),
      gain: view.getFloat32(15, true),
    };
  }

  getEqBand(mode: number, bandIndex: number): Ds3EqBand & { mode: number; q: number } {
    return this.decodeBand(
      this.exchange(Ds3Command.GET_EQ_PARAMS, (p) => {
        p[0] = mode & 0xff;
        p[1] = bandIndex & 0xff;
      }).payload,
    );
  }

  setEqBand(
    mode: number,
    band: { bandIndex: number; filterType: number; centerFreq: number; q: number; bandwidth?: number; gain: number },
  ): Ds3EqBand & { mode: number; q: number } {
    const clamp = (value: number, limits: { min: number; max: number }) =>
      Math.max(limits.min, Math.min(limits.max, value));

    return this.decodeBand(
      this.exchange(Ds3Command.SET_EQ_PARAMS, (p) => {
        const view = new DataView(p.buffer, p.byteOffset, p.byteLength);
        p[0] = mode & 0xff;
        p[1] = band.bandIndex & 0xff;
        p[2] = band.filterType & 0xff;
        // Clamped like the control centre does: an out-of-range float makes the
        // device reject the packet outright rather than just ignore that field.
        view.setFloat32(3, clamp(band.centerFreq, DS3_BAND_LIMITS.centerFreq), true);
        view.setFloat32(7, clamp(band.q, DS3_BAND_LIMITS.q), true);
        // Bandwidth is rounded to three decimals, matching their encoder.
        view.setFloat32(11, Math.round((band.bandwidth ?? band.q) * 1000) / 1000, true);
        view.setFloat32(15, clamp(band.gain, DS3_BAND_LIMITS.gain), true);
      }).payload,
    );
  }

  /** Read every band of a mode. `bandCount` is 8 on the DS3. */
  getEqBands(mode: number, bandCount = DS3_EQ_BAND_COUNT): Ds3EqBand[] {
    const bands: Ds3EqBand[] = [];
    for (let index = 0; index < bandCount; index++) {
      try {
        bands.push(this.getEqBand(mode, index));
      } catch (error) {
        this.log(`EQ band ${index} of mode ${mode} unavailable: ${error instanceof Error ? error.message : error}`);
        break;
      }
    }
    return bands;
  }

  /** Restore a mode's bands to factory values. */
  resetEqBands(mode: number): number {
    return this.exchange(Ds3Command.RESET_EQ_PARAMS, (p) => {
      p[0] = mode & 0xff;
    }).payload[0];
  }

  /**
   * Pre-gain and display name of a mode.
   * Payload: [0] mode, int32 LE gain @1, 16-byte name @5.
   */
  setModeGainAndName(mode: number, gain: number, name: string): void {
    this.exchange(Ds3Command.SET_MODE_GAIN_AND_NAME, (p) => {
      const view = new DataView(p.buffer, p.byteOffset, p.byteLength);
      p[0] = mode & 0xff;
      // Pre-gain is attenuation only: the control centre rejects anything outside
      // -50..0, so clamp rather than let the device reject the whole packet.
      view.setInt32(1, Math.max(DS3_PRE_GAIN_MIN, Math.min(0, Math.round(gain))), true);
      const bytes = name.slice(0, 16);
      for (let i = 0; i < bytes.length; i++) {
        p[5 + i] = bytes.charCodeAt(i) & 0xff;
      }
    });
  }

  /**
   * Restore a mode's bands to the default frequency layout, flat.
   *
   * This mirrors the control centre's `resetEqModeToDefaultFreqs`, which does not
   * use the firmware's own RESET_EQ_PARAMS - it writes each band explicitly with
   * the default centre frequency and everything else neutral (Peaking, 0 dB,
   * Q 0.71). That is deterministic, where the firmware reset restores whatever the
   * factory curve for that preset happened to be.
   */
  resetEqBandsToDefaults(mode: number, bandCount = DS3_EQ_BAND_COUNT): Ds3EqBand[] {
    const frequencies =
      DS3_DEFAULT_BAND_FREQUENCIES[bandCount] ?? DS3_DEFAULT_BAND_FREQUENCIES[DS3_EQ_BAND_COUNT];

    const written: Ds3EqBand[] = [];
    for (let bandIndex = 0; bandIndex < frequencies.length; bandIndex++) {
      written.push(
        this.setEqBand(mode, {
          bandIndex,
          filterType: DS3_DEFAULT_BAND.filterType,
          centerFreq: frequencies[bandIndex],
          q: DS3_DEFAULT_BAND.q,
          bandwidth: DS3_DEFAULT_BAND.bandwidth,
          gain: DS3_DEFAULT_BAND.gain,
        }),
      );
    }
    return written;
  }

  /** GET_SAMPLE_FORMAT replies with [uint32 LE rate, dsdMode]. */
  getSampleFormat(): { sampleRate: number; dsdMode: number } {
    const payload = this.exchange(Ds3Command.GET_SAMPLE_FORMAT).payload;
    const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
    return { sampleRate: view.getUint32(0, true), dsdMode: payload[4] };
  }

  getFirmwareVersion(): string {
    const payload = this.exchange(Ds3Command.GET_FIRMWARE_VERSION).payload;
    return [payload[0], payload[1], payload[2]].map(decodeVersionByte).join('.');
  }

  /** Reply is [ledIndex, red, green, blue, status], matching the control centre. */
  getLedStatus(ledIndex = 0): Ds3LedStatus {
    if (!Number.isInteger(ledIndex) || ledIndex < 0 || ledIndex > 7) {
      throw new UsbError(`LED index ${ledIndex} is out of range (0-7)`);
    }
    const payload = this.exchange(Ds3Command.GET_LED_STATUS, (p) => {
      p[0] = ledIndex;
    }).payload;
    const [index, r, g, b, status] = payload;
    const color = `#${[r, g, b]
      .map((channel) => channel.toString(16).padStart(2, '0'))
      .join('')}`;
    return { index, r, g, b, status, color };
  }

  /** Reply is [ledIndex, status] - the status is the second byte, not the first. */
  getLedSwitch(ledIndex = 0): number {
    return this.exchange(Ds3Command.GET_LED_SWITCH, (p) => {
      p[0] = ledIndex & 0xff;
    }).payload[1];
  }

  /** LED index is 0-7, status 0 or 1. */
  setLedSwitch(ledIndex: number, status: number): void {
    if (!Number.isInteger(ledIndex) || ledIndex < 0 || ledIndex > 7) {
      throw new UsbError(`LED index ${ledIndex} is out of range (0-7)`);
    }
    if (status !== 0 && status !== 1) {
      throw new UsbError(`LED status must be 0 or 1, got ${status}`);
    }
    this.exchange(Ds3Command.SET_LED_SWITCH, (p) => {
      p[0] = ledIndex;
      p[1] = status;
    });
  }

  getCurrentUacMode(): { mode: number; name: string } {
    const payload = this.exchange(Ds3Command.GET_CURRENT_UAC_MODE).payload;
    return { mode: payload[0], name: decodeCString(payload.subarray(1, 9)) };
  }

  /**
   * Switch between UAC 1.0 and UAC 2.0. The device re-enumerates afterwards -
   * Fosi's own app reloads the page - so the caller must expect the session to
   * die and the device to reappear as a new attachment.
   */
  setUacMode(mode: 0 | 1): void {
    this.send(Ds3Command.SET_UAC_MODE, (p) => {
      p[0] = mode;
    });
    // No reply is read: the device drops off the bus almost immediately.
    this.log('Sent UAC mode switch - the DAC will re-enumerate and this session will close.');
  }

  /**
   * Restart after a setting that is only persisted during device boot.
   * This is the sole intentional exception to the blocked OTA command range:
   * callers cannot send the neighbouring erase/upgrade commands through send().
   */
  reboot(): void {
    this.sendPacket(DS3_DEVICE_REBOOT_COMMAND);
    this.log('Sent device reboot - the DAC will re-enumerate and this session will close.');
  }

  /** Read everything cheap and scalar into a state snapshot. */
  readAll(): Ds3DeviceInfo {
    const info = emptyDs3DeviceInfo();

    const steps: [string, () => void][] = [
      ['firmware version', () => (info.firmwareVersion = this.getFirmwareVersion())],
      ['volume', () => (info.volume = this.getVolume())],
      ['gain mode', () => (info.gainMode = this.getGainMode())],
      ['filter mode', () => (info.filterMode = this.getFilterMode())],
      ['game mode', () => (info.gameMode = this.getGameMode())],
      ['upsample', () => (info.upsampleEnable = this.getUpsample())],
      ['LED switch', () => (info.ledSwitch = this.getLedSwitch())],
      [
        'EQ enable',
        () => {
          const eq = this.getEqEnable();
          info.eqEnable = eq.enabled;
          info.currentEqModeIndex = eq.mode;
        },
      ],
      ['EQ mode count', () => (info.eqModeCount = this.getEqModeCount())],
      [
        'sample format',
        () => {
          const format = this.getSampleFormat();
          info.sampleRate = format.sampleRate;
          info.dsdMode = format.dsdMode;
        },
      ],
      [
        'UAC mode',
        () => {
          const uac = this.getCurrentUacMode();
          info.currentUacMode = uac.mode;
          info.currentUacModeName = uac.name;
        },
      ],
    ];

    // One failed read must not lose the rest: a firmware revision that does not
    // implement a command simply leaves that field at its default.
    for (const [label, read] of steps) {
      try {
        read();
      } catch (error) {
        this.log(`DS3 ${label} unavailable: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    return info;
  }
}
