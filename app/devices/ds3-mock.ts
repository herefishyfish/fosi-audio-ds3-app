/**
 * Demo-mode DS3.
 *
 * An emulator has no USB host controller, so there is no way to reach a real DAC
 * from one. This stands in for `Ds3Client` with in-memory state, which makes the
 * whole UI - controls, EQ curve, band editing, console - exercisable without
 * hardware.
 *
 * It is deliberately *not* a stub that returns zeroes: the starting values match a
 * plausible DS3 so the EQ curve has a real shape and the screen looks like the
 * device. Writes are stored and echoed back exactly as the firmware does, so the
 * read-back-after-write flow behaves the same as on hardware.
 *
 * Anything using this is in demo mode and the UI says so. It must never be
 * selected implicitly - `connectDemoDevice()` is the only way in.
 */

import { toHex } from '~/usb/bytes';
import type { UsbDeviceInfo } from '~/usb';
import type { DeviceTopology } from '~/usb/descriptors';

import {
  DS3_EQ_BAND_COUNT,
  DS3_HEADER,
  DS3_PAYLOAD_OFFSET,
  DS3_DEFAULT_BAND,
  DS3_DEFAULT_BAND_FREQUENCIES,
  DS3_REPORT_LENGTH,
  DS3_UAC1_MODE,
  DS3_VOLUME_MAX,
  assertSafeCommand,
  emptyDs3DeviceInfo,
  type Ds3Controller,
  type Ds3DeviceInfo,
  type Ds3EqBand,
  type Ds3Reply,
} from './ds3-protocol';
import { VENDOR_ID_XMOS } from './fosi-ds3';

type MockBand = Ds3EqBand & { mode: number; q: number };

/**
 * Per-preset gain shapes, so demo mode behaves like a device with real presets -
 * switching actually changes the curve, which is what the EQ animation keys off.
 * Indices follow `EQ_PRESET_NAMES`; anything beyond falls back to flat.
 */
const PRESET_GAINS: Record<number, number[]> = {
  0: [-2, -1, 1, 3, 0, 4, 2, -2], // Preset
  1: [1, 2, 0, -1, 1, 3, 2, 1], // Jazz
  2: [2, 1, 0, 2, 3, 2, 1, 0], // Pop
  3: [5, 3, -1, -2, 0, 3, 4, 2], // Rock
  4: [0, 1, 2, 1, 0, -1, 1, 2], // Classic
  5: [4, 3, 1, 0, -1, 1, 2, 1], // R&B
  6: [3, 0, -2, 2, 5, 4, 1, -1], // 3A Game
};

/** Starting bands: the eight-band layout Fosi's editor opens with. */
function defaultBands(mode: number, bandCount = DS3_EQ_BAND_COUNT): MockBand[] {
  const gains = PRESET_GAINS[mode] ?? [];
  const frequencies =
    DS3_DEFAULT_BAND_FREQUENCIES[bandCount] ?? DS3_DEFAULT_BAND_FREQUENCIES[DS3_EQ_BAND_COUNT];

  return frequencies.map((centerFreq, index) => ({
    mode,
    bandIndex: index,
    filterType: DS3_DEFAULT_BAND.filterType,
    centerFreq,
    // Preset shapes only cover the first eight; extra bands start flat.
    q: DS3_DEFAULT_BAND.q,
    bandwidth: DS3_DEFAULT_BAND.bandwidth,
    gain: gains[index] ?? 0,
  }));
}

const PRESET_COUNT = 10;
const FACTORY_PRESETS = 7;

export class MockDs3Client implements Ds3Controller {
  private state: Ds3DeviceInfo;
  /** Bands per preset, materialised lazily. */
  private bandsByMode = new Map<number, MockBand[]>();
  private modeGain = new Map<number, number>();
  private lastCommand = 0;

  constructor(private log: (message: string) => void = () => undefined) {
    this.state = {
      ...emptyDs3DeviceInfo(),
      // Mode 1 is UAC 1.0 on this device - see `DS3_UAC1_MODE`. Starting there
      // means demo mode opens with game mode available, matching a DS3 out of the
      // box.
      currentUacMode: 1,
      currentUacModeName: 'UAC 1.0',
      currentEqModeIndex: 7,
      eqEnable: true,
      eqModeCount: { total: PRESET_COUNT, predefined: FACTORY_PRESETS },
      volume: 31,
      // Within the real 0-60 range.
      ledSwitch: 1,
      gainMode: 0,
      // 3 is Fast Linear LR.
      filterMode: 3,
      gameMode: 0,
      dsdMode: 0,
      sampleRate: 48000,
      upsampleEnable: false,
      firmwareVersion: '1.4.15',
    };
  }

  /**
   * Bands for a mode, materialised at the count the caller expects. A custom
   * preset asked for 32 must not come back with the 8 a previous call cached.
   */
  private bands(mode: number, bandCount = DS3_EQ_BAND_COUNT): MockBand[] {
    let bands = this.bandsByMode.get(mode);
    if (!bands || bands.length < bandCount) {
      bands = defaultBands(mode, bandCount);
      this.bandsByMode.set(mode, bands);
    }
    return bands;
  }

  // --- Session lifecycle ---

  claim(): boolean {
    return true;
  }

  release(): void {
    // Nothing to release.
  }

  // --- Raw protocol, for the console screen ---

  send(command: number): void {
    assertSafeCommand(command);
    this.lastCommand = command;
    this.log(`[demo] would send command 0x${command.toString(16).toUpperCase()}`);
  }

  /**
   * Synthesise a reply for the last command. Only the framing is faithful; the
   * payload is zeroed, because inventing plausible-looking bytes for an arbitrary
   * command would make demo mode misleading when read as a protocol trace.
   */
  receive(expectedCommand?: number): Ds3Reply {
    const command = expectedCommand ?? this.lastCommand;
    const raw = new Uint8Array(DS3_REPORT_LENGTH);
    raw[0] = DS3_HEADER;
    raw[1] = command;
    this.log(`[demo] synthesised reply ${toHex(raw.subarray(0, 4))}`);
    return { command, payload: raw.subarray(DS3_PAYLOAD_OFFSET), raw };
  }

  // --- Scalar settings ---

  getVolume(): number {
    return this.state.volume;
  }

  setVolume(volume: number): number {
    this.state.volume = Math.max(0, Math.min(DS3_VOLUME_MAX, Math.round(volume)));
    return this.state.volume;
  }

  getGainMode(): number {
    return this.state.gainMode;
  }

  setGainMode(mode: number): number {
    this.state.gainMode = mode & 0xff;
    return this.state.gainMode;
  }

  getFilterMode(): number {
    return this.state.filterMode;
  }

  setFilterMode(mode: number): number {
    this.state.filterMode = mode & 0xff;
    return this.state.filterMode;
  }

  getGameMode(): number {
    return this.state.gameMode;
  }

  setGameMode(mode: number): number {
    this.state.gameMode = mode & 0xff;
    return this.state.gameMode;
  }

  getUpsample(): boolean {
    return this.state.upsampleEnable;
  }

  setUpsample(enabled: boolean): boolean {
    this.state.upsampleEnable = enabled;
    return this.state.upsampleEnable;
  }

  getEqEnable(): { enabled: boolean; mode: number } {
    return { enabled: this.state.eqEnable, mode: this.state.currentEqModeIndex };
  }

  setEqEnable(enabled: boolean): { status: number; enabled: boolean; mode: number } {
    this.state.eqEnable = enabled;
    return { status: 0, enabled, mode: this.state.currentEqModeIndex };
  }

  getEqModeCount(): { total: number; predefined: number } {
    return this.state.eqModeCount;
  }

  getEqMode(mode?: number): { index: number; gain: number; name: string } {
    const index = mode === undefined || mode === 0xff ? this.state.currentEqModeIndex : mode;
    return { index, gain: this.modeGain.get(index) ?? 0, name: `Preset ${index}` };
  }

  setEqMode(index: number): number {
    this.state.currentEqModeIndex = index & 0xff;
    return this.state.currentEqModeIndex;
  }

  saveEqMode(): number {
    this.log(`[demo] saved EQ mode ${this.state.currentEqModeIndex}`);
    return 0;
  }

  // --- EQ bands ---

  getEqBand(mode: number, bandIndex: number): MockBand {
    const band = this.bands(mode)[bandIndex];
    if (!band) {
      throw new Error(`Demo device has no band ${bandIndex}`);
    }
    return { ...band };
  }

  setEqBand(
    mode: number,
    band: {
      bandIndex: number;
      filterType: number;
      centerFreq: number;
      q: number;
      bandwidth?: number;
      gain: number;
    },
  ): MockBand {
    const bands = this.bands(mode);
    const updated: MockBand = {
      mode,
      bandIndex: band.bandIndex,
      filterType: band.filterType,
      centerFreq: band.centerFreq,
      q: band.q,
      bandwidth: band.bandwidth ?? band.q,
      gain: band.gain,
    };
    bands[band.bandIndex] = updated;
    return { ...updated };
  }

  getEqBands(mode: number, bandCount = DS3_EQ_BAND_COUNT): Ds3EqBand[] {
    return this.bands(mode, bandCount)
      .slice(0, bandCount)
      .map((band) => ({ ...band }));
  }

  resetEqBands(mode: number): number {
    this.bandsByMode.set(mode, defaultBands(mode));
    this.modeGain.set(mode, 0);
    return 0;
  }

  /** Default centre frequencies, flat - same contract as the real client. */
  resetEqBandsToDefaults(mode: number, bandCount = DS3_EQ_BAND_COUNT): Ds3EqBand[] {
    const frequencies =
      DS3_DEFAULT_BAND_FREQUENCIES[bandCount] ?? DS3_DEFAULT_BAND_FREQUENCIES[DS3_EQ_BAND_COUNT];

    const reset: MockBand[] = frequencies.map((centerFreq, bandIndex) => ({
      mode,
      bandIndex,
      filterType: DS3_DEFAULT_BAND.filterType,
      centerFreq,
      q: DS3_DEFAULT_BAND.q,
      bandwidth: DS3_DEFAULT_BAND.bandwidth,
      gain: DS3_DEFAULT_BAND.gain,
    }));

    this.bandsByMode.set(mode, reset);
    this.modeGain.set(mode, 0);
    return reset.map((band) => ({ ...band }));
  }

  setModeGainAndName(mode: number, gain: number): void {
    this.modeGain.set(mode, Math.round(gain));
  }

  // --- Read-only state ---

  getSampleFormat(): { sampleRate: number; dsdMode: number } {
    return { sampleRate: this.state.sampleRate, dsdMode: this.state.dsdMode };
  }

  getFirmwareVersion(): string {
    return this.state.firmwareVersion;
  }

  getLedStatus(ledIndex = 0) {
    return {
      index: ledIndex,
      r: 0xff,
      g: 0x4d,
      b: 0,
      status: this.state.ledSwitch,
      color: '#ff4d00',
    };
  }

  getLedSwitch(_ledIndex = 0): number {
    return this.state.ledSwitch;
  }

  setLedSwitch(_ledIndex: number, status: number): void {
    this.state.ledSwitch = status === 1 ? 1 : 0;
  }

  getCurrentUacMode(): { mode: number; name: string } {
    return { mode: this.state.currentUacMode, name: this.state.currentUacModeName };
  }

  setUacMode(mode: 0 | 1): void {
    this.state.currentUacMode = mode;
    this.state.currentUacModeName = mode === DS3_UAC1_MODE ? 'UAC 1.0' : 'UAC 2.0';
  }

  reboot(): void {
    this.log('[demo] rebooted device');
  }

  readAll(): Ds3DeviceInfo {
    return { ...this.state };
  }
}

/** A device record matching a real DS3, so the list and headers look right. */
export function demoDevice(): UsbDeviceInfo {
  return {
    key: 'demo/fosi-ds3',
    deviceId: 0,
    vendorId: VENDOR_ID_XMOS,
    productId: 0x80d5,
    deviceClass: 0xef,
    deviceSubclass: 0x02,
    deviceProtocol: 0x01,
    manufacturerName: 'Fosi Audio',
    productName: 'Fosi Audio DS3',
    version: '1.00',
    hasPermission: true,
    configurations: [],
    interfaces: [
      {
        id: 3,
        alternateSetting: 0,
        interfaceClass: 0x03,
        interfaceSubclass: 0,
        interfaceProtocol: 0,
        endpoints: [
          { address: 0x83, number: 3, direction: 'in', type: 'interrupt', maxPacketSize: 64, interval: 1 },
          { address: 0x03, number: 3, direction: 'out', type: 'interrupt', maxPacketSize: 64, interval: 1 },
        ],
      },
    ],
  };
}

/** A topology with the one HID interface the protocol needs. */
export function demoTopology(): DeviceTopology {
  return {
    hidInterfaces: [{ interfaceNumber: 3, hidVersion: '1.11', reportDescriptorLength: 34 }],
    descriptors: [
      {
        offset: 0,
        type: 0x01,
        typeName: 'Device',
        depth: 0,
        summary: 'Demo mode - no USB traffic is taking place',
        details: ['idVendor 0x20B1', 'idProduct 0x80D5', 'bcdDevice 1.00'],
        hexBytes: '(synthetic)',
      },
      {
        offset: 18,
        type: 0x04,
        typeName: 'Interface',
        depth: 1,
        summary: 'Interface 3 alt 0: HID, 2 endpoints',
        details: ['bInterfaceNumber 3', 'bInterfaceClass 0x03 (HID)'],
        hexBytes: '(synthetic)',
      },
    ],
    warnings: ['Demo mode: values are in-memory, nothing is read from or written to hardware.'],
  };
}
