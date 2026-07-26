/**
 * Reactive application state.
 *
 * One store instance for the whole app, exposed as plain `reactive`/`readonly`
 * refs so components stay dumb. All USB errors are funnelled into `log` and
 * `lastError` rather than thrown at the UI.
 */

import { reactive, ref } from 'nativescript-vue';
import type { Ref } from 'nativescript-vue';

import type { Setting, SettingContext, SettingValue } from '~/devices';
import { buildSettings, isDs3 } from '~/devices';
import { Ds3Client, findDs3HidInterface } from '~/devices/ds3-protocol';
import type { Ds3Controller } from '~/devices/ds3-protocol';
import { MockDs3Client, demoDevice, demoTopology } from '~/devices/ds3-mock';
import type { DeviceTopology } from '~/usb/descriptors';
import { parseTopology } from '~/usb/descriptors';
import { HidClient } from '~/usb/hid';
import type { UsbDeviceInfo, UsbSession } from '~/usb';
import { usb } from '~/usb';

export interface LogEntry {
  at: number;
  /** `info` for narration, `error` for anything that failed. */
  level: 'info' | 'error';
  message: string;
}

/** A setting plus its live value and per-setting error state. */
export interface LiveSetting {
  setting: Setting;
  value: SettingValue;
  /** Set when the last read or write for this control failed. */
  error?: string;
  /** True while a write is in flight, so the UI can avoid feedback loops. */
  busy: boolean;
}

const MAX_LOG_ENTRIES = 300;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// --- Device list ---

const devices = ref<UsbDeviceInfo[]>([]);
const scanning = ref(false);
const log = ref<LogEntry[]>([]);
const lastError = ref<string | undefined>(undefined);

// --- Connected device ---

const connectedDevice = ref<UsbDeviceInfo | undefined>(undefined);
const topology = ref<DeviceTopology | undefined>(undefined);
const isKnownDs3 = ref(false);
const demoMode = ref(false);
const settings = reactive(new Map<string, LiveSetting>());
const settingOrder = ref<string[]>([]);
const connecting = ref(false);

/** Non-reactive handles - Vue must not proxy native objects. */
let session: UsbSession | undefined;
let ds3: Ds3Controller | undefined;
const hidClients = new Map<number, HidClient>();

let listenersWired = false;

function appendLog(level: LogEntry['level'], message: string): void {
  const entries = [...log.value, { at: Date.now(), level, message }];
  log.value = entries.length > MAX_LOG_ENTRIES ? entries.slice(-MAX_LOG_ENTRIES) : entries;
  if (level === 'error') {
    lastError.value = message;
  }
}

function context(): SettingContext {
  if (!connectedDevice.value || !topology.value) {
    throw new Error('No device is connected');
  }
  return {
    device: connectedDevice.value,
    session,
    topology: topology.value,
    ds3,
    hid: hidClients,
    log: (message) => appendLog('info', message),
  };
}

function wireListeners(): void {
  if (listenersWired) {
    return;
  }
  listenersWired = true;

  const backend = usb();

  backend.onAttach((device) => {
    appendLog('info', `Attached: ${describeDevice(device)}`);
    refreshDevices();
  });

  backend.onDetach((deviceKey) => {
    appendLog('info', `Detached: ${deviceKey}`);
    if (connectedDevice.value?.key === deviceKey) {
      appendLog('error', 'The connected device was unplugged.');
      disconnect();
    }
    refreshDevices();
  });
}

export function describeDevice(device: UsbDeviceInfo): string {
  const name = device.productName ?? 'Unnamed device';
  const maker = device.manufacturerName ? `${device.manufacturerName} ` : '';
  return `${maker}${name}`;
}

/** Re-read the attached device list. Cheap; safe to call on every page show. */
export function refreshDevices(): void {
  const backend = usb();
  if (!backend.available) {
    devices.value = [];
    return;
  }

  wireListeners();
  scanning.value = true;
  try {
    devices.value = backend.listDevices();
  } catch (error) {
    appendLog('error', `Could not list USB devices: ${errorMessage(error)}`);
    devices.value = [];
  } finally {
    scanning.value = false;
  }
}

/** Ask the user for access to a device. Returns whether it was granted. */
export async function requestPermission(device: UsbDeviceInfo): Promise<boolean> {
  try {
    const granted = await usb().requestPermission(device.key);
    appendLog(
      granted ? 'info' : 'error',
      granted
        ? `Access granted to ${describeDevice(device)}`
        : `Access denied to ${describeDevice(device)}`,
    );
    refreshDevices();
    return granted;
  } catch (error) {
    appendLog('error', `Permission request failed: ${errorMessage(error)}`);
    return false;
  }
}

/**
 * Open a device, parse its descriptors, and build its control list.
 *
 * The DS3 exposes its controls over HID, so the one thing that matters here is
 * finding and claiming that interface. A failure is reported, not swallowed.
 */
export async function connect(device: UsbDeviceInfo): Promise<boolean> {
  disconnect();
  connecting.value = true;
  lastError.value = undefined;

  try {
    if (!usb().hasPermission(device.key)) {
      const granted = await requestPermission(device);
      if (!granted) {
        return false;
      }
    }

    session = usb().open(device.key);
    connectedDevice.value = session.device;
    appendLog('info', `Opened ${describeDevice(session.device)}`);

    const raw = session.rawDescriptors();
    appendLog('info', `Read ${raw.length} bytes of descriptors`);

    const parsed = parseTopology(raw);
    topology.value = parsed;
    parsed.warnings.forEach((warning) => appendLog('info', warning));

    hidClients.clear();
    for (const hid of parsed.hidInterfaces) {
      hidClients.set(hid.interfaceNumber, HidClient.forInterface(session, hid));
    }

    // Android does not hold the HID interface the way it holds the audio ones, so
    // a failed claim here is a real problem rather than something to work around.
    isKnownDs3.value = isDs3(session.device, parsed);
    if (isKnownDs3.value) {
      const hid = findDs3HidInterface(session, parsed, (message) => appendLog('info', message));
      if (hid) {
        const client = new Ds3Client(session, hid.interfaceNumber, (message) =>
          appendLog('info', message),
        );
        if (client.claim()) {
          ds3 = client;
          appendLog('info', `DS3 protocol ready on HID interface ${hid.interfaceNumber}`);
        } else {
          appendLog('error', `Could not claim HID interface ${hid.interfaceNumber} for the DS3 protocol`);
        }
      } else {
        appendLog('error', 'This DS3 exposed no HID interface, so its vendor controls are unavailable.');
      }
    }

    if (!isKnownDs3.value) {
      appendLog('error', 'This is not a Fosi Audio DS3, so there are no controls to show.');
    }

    loadSettings();
    return true;
  } catch (error) {
    appendLog('error', `Connect failed: ${errorMessage(error)}`);
    disconnect();
    return false;
  } finally {
    connecting.value = false;
  }
}

function loadSettings(): void {
  settings.clear();
  settingOrder.value = [];

  const built = buildSettings(context());
  const order: string[] = [];

  for (const setting of built) {
    const live: LiveSetting = { setting, value: defaultValue(setting), busy: false };
    try {
      live.value = readSetting(setting);
    } catch (error) {
      live.error = errorMessage(error);
      appendLog('error', `Reading "${setting.label}" failed: ${live.error}`);
    }
    settings.set(setting.key, live);
    order.push(setting.key);
  }

  settingOrder.value = order;
  appendLog('info', `Built ${order.length} control${order.length === 1 ? '' : 's'}`);
}

function defaultValue(setting: Setting): SettingValue {
  switch (setting.kind) {
    case 'switch':
      return false;
    case 'slider':
      return setting.min;
    case 'choice':
      return setting.options[0]?.value ?? 0;
    case 'info':
      return '';
  }
}

function readSetting(setting: Setting): SettingValue {
  return setting.read(context());
}

/** Re-read one control from the device. */
export function refreshSetting(key: string): void {
  const live = settings.get(key);
  if (!live) {
    return;
  }

  try {
    live.value = readSetting(live.setting);
    live.error = undefined;
  } catch (error) {
    live.error = errorMessage(error);
  }
}

/** Re-read every control. Used after a write that might have side effects. */
export function refreshAllSettings(): void {
  settingOrder.value.forEach(refreshSetting);
}

/**
 * Write a control, then read it back so the UI shows what the device actually
 * accepted rather than what we asked for.
 */
export function writeSetting(key: string, value: SettingValue): void {
  const live = settings.get(key);
  if (!live || live.setting.kind === 'info' || live.busy) {
    return;
  }

  const setting = live.setting;
  live.busy = true;
  // Optimistic, so sliders do not snap back while the transfer is in flight.
  const previous = live.value;
  live.value = value;

  try {
    switch (setting.kind) {
      case 'switch':
        setting.write(context(), Boolean(value));
        break;
      case 'slider':
        setting.write(context(), Number(value));
        break;
      case 'choice':
        setting.write(context(), Number(value));
        break;
    }

    live.error = undefined;
    appendLog('info', `Set ${setting.label} to ${formatValue(setting, value)}`);

    try {
      live.value = readSetting(setting);
    } catch {
      // Write-only controls exist; keeping the optimistic value is correct there.
    }
  } catch (error) {
    live.value = previous;
    live.error = errorMessage(error);
    appendLog('error', `Writing "${setting.label}" failed: ${live.error}`);
  } finally {
    live.busy = false;
  }
}

export function formatValue(setting: Setting, value: SettingValue): string {
  switch (setting.kind) {
    case 'switch':
      return value ? 'On' : 'Off';
    case 'slider':
      return setting.format
        ? setting.format(Number(value))
        : `${Number(value).toFixed(setting.step < 1 ? 1 : 0)}${setting.unit ? ` ${setting.unit}` : ''}`;
    case 'choice':
      return setting.options.find((option) => option.value === Number(value))?.label ?? String(value);
    case 'info':
      return String(value);
  }
}

/**
 * Enter demo mode: a DS3 backed by in-memory state instead of USB.
 *
 * Emulators have no USB host controller, so this is the only way to exercise the
 * controls, EQ curve and console without hardware. Every screen shows a demo
 * banner while it is active so it cannot be mistaken for a real device.
 */
export function connectDemoDevice(): boolean {
  disconnect();
  connecting.value = true;
  lastError.value = undefined;

  try {
    connectedDevice.value = demoDevice();
    topology.value = demoTopology();
    ds3 = new MockDs3Client((message) => appendLog('info', message));
    isKnownDs3.value = true;
    demoMode.value = true;

    appendLog('info', 'Demo mode: simulated Fosi Audio DS3, no USB traffic.');
    loadSettings();
    return true;
  } catch (error) {
    appendLog('error', `Could not start demo mode: ${errorMessage(error)}`);
    disconnect();
    return false;
  } finally {
    connecting.value = false;
  }
}

/** Close the device and clear everything derived from it. */
export function disconnect(): void {
  if (ds3) {
    try {
      ds3.release();
    } catch {
      // Already gone.
    }
    ds3 = undefined;
  }

  hidClients.clear();

  if (session) {
    try {
      session.close();
      appendLog('info', 'Closed device');
    } catch {
      // Already gone.
    }
    session = undefined;
  }

  connectedDevice.value = undefined;
  topology.value = undefined;
  isKnownDs3.value = false;
  demoMode.value = false;
  settings.clear();
  settingOrder.value = [];
}

/** Raw session access for the console screen. Undefined when disconnected. */
export function activeSession(): UsbSession | undefined {
  return session;
}

export function activeDs3(): Ds3Controller | undefined {
  return ds3;
}

export function activeHid(): Map<number, HidClient> {
  return hidClients;
}

export function logInfo(message: string): void {
  appendLog('info', message);
}

export function logError(message: string): void {
  appendLog('error', message);
}

export function clearLog(): void {
  log.value = [];
  lastError.value = undefined;
}

/**
 * A ref components may read but not reassign.
 *
 * Deliberately not Vue's `readonly()`: that wraps the value in a deep-readonly
 * proxy, which turns every `UsbDeviceInfo` the UI touches into a
 * `DeepReadonly<UsbDeviceInfo>` that no longer satisfies the functions here. All
 * we want is to stop components writing `.value`, which the type alone does.
 */
type ReadonlyRef<T> = Readonly<Ref<T>>;

export const store = {
  devices: devices as ReadonlyRef<UsbDeviceInfo[]>,
  scanning: scanning as ReadonlyRef<boolean>,
  connecting: connecting as ReadonlyRef<boolean>,
  connectedDevice: connectedDevice as ReadonlyRef<UsbDeviceInfo | undefined>,
  topology: topology as ReadonlyRef<DeviceTopology | undefined>,
  isKnownDs3: isKnownDs3 as ReadonlyRef<boolean>,
  demoMode: demoMode as ReadonlyRef<boolean>,
  settings,
  settingOrder: settingOrder as ReadonlyRef<string[]>,
  log: log as ReadonlyRef<LogEntry[]>,
  lastError: lastError as ReadonlyRef<string | undefined>,
};
