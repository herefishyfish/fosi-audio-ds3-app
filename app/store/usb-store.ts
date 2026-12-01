/**
 * Reactive application state.
 *
 * One store instance for the whole app, exposed as plain `reactive`/`readonly`
 * refs so components stay dumb. All USB errors are funnelled into `log` and
 * `lastError` rather than thrown at the UI.
 */

import { ref } from 'nativescript-vue';
import type { Ref } from 'nativescript-vue';

import type { Setting, SettingContext, SettingValue } from '~/devices';
import { buildSettings } from '~/devices';
import { isKnownDs3Device } from '~/devices/fosi-ds3';
import { DS3_UAC1_MODE, promisifyController } from '~/devices/ds3-protocol';
import type { Ds3ControllerAsync } from '~/devices/ds3-protocol';
import { MockDs3Client, demoDevice, demoTopology } from '~/devices/ds3-mock';
import type { DeviceTopology } from '~/usb/descriptors';
import type { UsbDeviceInfo } from '~/usb';
import { usb } from '~/usb';
import type { HidClientAsync } from '~/usb/worker-client';
import { UsbWorkerClient } from '~/usb/worker-client';
import type { EqPresetChangeResult, HardwareStateDelta } from '~/usb/worker-protocol';

export interface LogEntry {
  at: number;
  /** `info` for narration, `error` for anything that failed. */
  level: 'info' | 'error';
  message: string;
}

export interface SettingWritePayload {
  key: string;
  value: number | boolean;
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
const settings = ref<Record<string, LiveSetting>>({});

function getSetting(key: string): LiveSetting | undefined {
  return settings.value[key];
}

function setSetting(key: string, live: LiveSetting): void {
  settings.value = { ...settings.value, [key]: live };
}

function clearSettings(): void {
  settings.value = {};
}
const settingOrder = ref<string[]>([]);
const connecting = ref(false);
const reconnecting = ref(false);
const eqEnabled = ref(false);

/**
 * True while the DAC is in UAC 1.0 (mode index 1 - see `DS3_UAC1_MODE`).
 *
 * The two modes are exclusive: UAC 1.0 gives you game mode, UAC 2.0 gives you the
 * EQ, the digital filter and upsampling. Volume and gain work in both. Screens read
 * this to hide what the device will ignore rather than letting writes silently do
 * nothing, which is exactly how game mode and then the EQ each failed - offered in
 * the wrong mode, written without error, and never applied.
 */
const inUac1 = ref(true);

/**
 * True when the DS3 vendor protocol is claimed and usable.
 *
 * The EQ needs this and nothing else - it is not tied to a UAC mode, whatever the
 * previous gate implied.
 */
const ds3Ready = ref(false);
const eqMode = ref(0);

/** Non-reactive handles - Vue must not proxy these. */
let ds3: Ds3ControllerAsync | undefined;
const hidClients = new Map<number, HidClientAsync>();
/** True while a real device is open on the worker, as opposed to demo mode. */
let workerDeviceOpen = false;
let pendingReconnect = false;
let reconnectFallbackTimer: ReturnType<typeof setTimeout> | undefined;
let reconnectErrorTimer: ReturnType<typeof setTimeout> | undefined;

function setPendingReconnect(active: boolean): void {
  pendingReconnect = active;
  reconnecting.value = active;
  if (!active) {
    if (reconnectFallbackTimer) {
      clearTimeout(reconnectFallbackTimer);
      reconnectFallbackTimer = undefined;
    }
    if (reconnectErrorTimer) {
      clearTimeout(reconnectErrorTimer);
      reconnectErrorTimer = undefined;
    }
  }
}

function armReconnectFallback(timeoutMs = 10000): void {
  if (reconnectFallbackTimer) {
    clearTimeout(reconnectFallbackTimer);
  }
  reconnectFallbackTimer = setTimeout(() => {
    reconnectFallbackTimer = undefined;
    setPendingReconnect(false);
    if (connectedDevice.value) {
      void refreshAllSettings().then(refreshEqState);
    }
  }, timeoutMs);
}

let listenersWired = false;

function appendLog(level: LogEntry['level'], message: string): void {
  const entries = [...log.value, { at: Date.now(), level, message }];
  log.value = entries.length > MAX_LOG_ENTRIES ? entries.slice(-MAX_LOG_ENTRIES) : entries;
  if (level === 'error') {
    lastError.value = message;
  }
}

/**
 * The USB worker. Created on first use and kept for the app's lifetime - starting
 * a JS VM is not free, and reconnects are common enough (every UAC mode switch
 * re-enumerates the device) that tearing it down each time would be wasteful.
 */
let workerClient: UsbWorkerClient | undefined;

function applyHardwareState(delta: HardwareStateDelta): void {
  const changed: Array<[string, number | undefined]> = [
    ['ds3.volume', delta.volume],
    ['ds3.gainMode', delta.gainMode],
  ];

  for (const [key, value] of changed) {
    if (value === undefined) {
      continue;
    }
    const live = getSetting(key);
    // Writes and active gestures keep ownership of their optimistic value. Setter
    // echoes and worker transactions reconcile anything the device did not adopt.
    if (!live || live.busy || isHeld(key) || live.value === value) {
      continue;
    }
    setSetting(key, { ...live, value, error: undefined });
  }
}

function worker(): UsbWorkerClient {
  workerClient ??= new UsbWorkerClient(
    (message) => appendLog('info', message),
    applyHardwareState,
  );
  return workerClient;
}

function context(): SettingContext {
  if (!connectedDevice.value || !topology.value) {
    throw new Error('No device is connected');
  }
  return {
    device: connectedDevice.value,
    topology: topology.value,
    ds3,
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
    if (pendingReconnect && isKnownDs3Device(device)) {
      setPendingReconnect(false);
      // Mark the scheduled reconnect immediately so the visible Home page does
      // not race this callback by opening the same USB device itself.
      connecting.value = true;
      setTimeout(() => {
        void connect(device);
      }, 350);
    }
  });

  backend.onDetach((deviceKey) => {
    appendLog('info', `Detached: ${deviceKey}`);
    if (connectedDevice.value?.key === deviceKey) {
      const expected = pendingReconnect;
      appendLog(expected ? 'info' : 'error', expected
        ? 'The DS3 is restarting; waiting for it to reappear.'
        : 'The connected device was unplugged.');
      disconnect(!expected);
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
    // Consent must be asked for here: it needs an Activity and a broadcast
    // receiver, neither of which a worker has. The grant is per app, so the worker
    // can open the device once this returns.
    if (!usb().hasPermission(device.key)) {
      const granted = await requestPermission(device);
      if (!granted) {
        return false;
      }
    }

    const opened = await worker().open(device.key);
    workerDeviceOpen = true;

    connectedDevice.value = opened.device;
    topology.value = opened.topology;
    isKnownDs3.value = opened.isKnownDs3;

    hidClients.clear();
    for (const interfaceNumber of opened.hidInterfaces) {
      hidClients.set(interfaceNumber, worker().hid(interfaceNumber));
    }

    if (opened.ds3Ready) {
      ds3 = worker().ds3();
      ds3Ready.value = true;
    } else if (opened.isKnownDs3) {
      // The worker has already logged which step failed.
      appendLog('error', 'The DS3 vendor controls are unavailable on this connection.');
    }

    if (!opened.isKnownDs3) {
      appendLog('error', 'This is not a Fosi Audio DS3, so there are no controls to show.');
    }

    await loadSettings();
    return true;
  } catch (error) {
    appendLog('error', `Connect failed: ${errorMessage(error)}`);
    disconnect();
    return false;
  } finally {
    connecting.value = false;
  }
}

async function loadSettings(): Promise<void> {
  const sessionDeviceKey = connectedDevice.value?.key;
  clearSettings();
  settingOrder.value = [];

  const built = await buildSettings(context());
  if (connectedDevice.value?.key !== sessionDeviceKey) {
    return;
  }
  const order: string[] = [];

  // Each control is published as soon as it has been read, so the screen fills in
  // as the worker answers rather than staying blank until the last transfer.
  for (const setting of built) {
    const live: LiveSetting = { setting, value: defaultValue(setting), busy: false };
    try {
      live.value = await readSetting(setting);
    } catch (error) {
      live.error = errorMessage(error);
      appendLog('error', `Reading "${setting.label}" failed: ${live.error}`);
    }
    if (connectedDevice.value?.key !== sessionDeviceKey) {
      return;
    }
    setSetting(setting.key, live);
    order.push(setting.key);
    settingOrder.value = [...order];
  }

  if (connectedDevice.value?.key !== sessionDeviceKey) {
    return;
  }
  await refreshEqState();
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

function readSetting(setting: Setting): Promise<SettingValue> {
  return setting.read(context());
}

/**
 * How long after a write a control is left alone by background reads.
 *
 * A slider drag writes continuously, so each write pushes this out and worker
 * hardware-state deltas stay off the control for as long as the finger is down.
 */
const INTERACTION_HOLD_MS = 200;

/** Key -> the time after which background reads may touch it again. */
const interactionHold = new Map<string, number>();

function holdSetting(key: string): void {
  interactionHold.set(key, Date.now() + INTERACTION_HOLD_MS);
}

function isHeld(key: string): boolean {
  const until = interactionHold.get(key);
  if (until === undefined) {
    return false;
  }
  if (Date.now() >= until) {
    interactionHold.delete(key);
    return false;
  }
  return true;
}

/**
 * Re-read one control from the device.
 *
 * Skipped while the user is working the control. Without this, a requested read
 * issued mid-drag can land a few frames later and yank the thumb back to where the
 * finger used to be. Hardware-button polling is handled separately by the worker.
 */
export async function refreshSetting(key: string): Promise<void> {
  const live = getSetting(key);
  if (!live || live.busy || isHeld(key)) {
    return;
  }

  try {
    const value = await readSetting(live.setting);
    // Re-read the entry: a write may have landed while the transfer was in
    // flight, and clobbering its optimistic value with a stale read is exactly
    // the "tap twice" bug this store works to avoid. Same for a drag that started
    // while the read was in flight.
    const current = getSetting(key);
    if (current && !current.busy && !isHeld(key)) {
      setSetting(key, { ...current, value, error: undefined });
    }
  } catch (error) {
    const current = getSetting(key);
    if (current) {
      setSetting(key, { ...current, error: errorMessage(error) });
    }
  }
}

/**
 * Re-read every control, one at a time.
 *
 * Sequential rather than parallel: they all queue behind the same single serial
 * pipe to the device anyway, and issuing them in order keeps the log readable.
 */
export async function refreshAllSettings(): Promise<void> {
  for (const key of settingOrder.value) {
    await refreshSetting(key);
  }
}

/**
 * Writes after which the DS3 drops off the bus and comes back.
 *
 * The UAC control reloads the control centre page after `setUacMode`. Game-mode
 * changes take effect without making the device leave the USB bus.
 */
function reenumeratesDevice(key: string): boolean {
  return key === 'ds3.uacMode';
}

/**
 * The newest value for a control whose previous write is still in flight.
 *
 * Only ever one per key: intermediate positions of a drag are worth nothing once a
 * newer one exists, but the last one decides where the control ends up.
 */
const pendingWrites = new Map<string, SettingValue>();

/**
 * Write a control, then read it back so the UI shows what the device actually
 * accepted rather than what we asked for.
 */
export async function writeSetting(key: string, value: SettingValue): Promise<void> {
  const live = getSetting(key);
  if (!live || live.setting.kind === 'info') {
    return;
  }

  // A write while one is in flight is queued, not dropped. Volume writes go out
  // every 70 ms during a drag and each is a round trip to the worker, so dropping
  // them left the device on whichever value happened not to collide - usually not
  // the one under the finger when it lifted.
  if (live.busy) {
    pendingWrites.set(key, value);
    holdSetting(key);
    setSetting(key, { ...live, value });
    return;
  }

  const setting = live.setting;
  const previous = live.value;
  const sessionDeviceKey = connectedDevice.value?.key;
  // Armed only for writes that really do restart the device: leaving the flag
  // set otherwise hijacks an unrelated later attach.
  const restarting = !demoMode.value && reenumeratesDevice(key);
  // Keep background reads off this control for a moment: a write means the user is
  // working it, and a poll landing mid-drag fights the finger.
  holdSetting(key);
  // Replace the entry instead of mutating a nested object, so Vue invalidates
  // SettingRow now - the control shows the new value immediately and the worker
  // catches up.
  setSetting(key, { ...live, value, busy: true, error: undefined });

  try {
    let adopted: SettingValue | undefined;
    if (restarting) {
      setPendingReconnect(true);
      armReconnectFallback(10000);
    }

    switch (setting.kind) {
      case 'switch': {
        const result = !demoMode.value && key === 'ds3.ledSwitch'
          ? await worker().setLedSwitchConfirmed(Boolean(value))
          : await setting.write(context(), Boolean(value));
        if (typeof result === 'boolean') {
          adopted = result;
        }
        break;
      }
      case 'slider': {
        const result = await setting.write(context(), Number(value));
        if (typeof result === 'number') {
          adopted = result;
        }
        break;
      }
      case 'choice':
        if (!demoMode.value && key === 'ds3.gameMode') {
          const changed = await worker().setGameModeSettled(Number(value));
          adopted = changed.mode;
        } else {
          const result = await setting.write(context(), Number(value));
          if (typeof result === 'number') {
            adopted = result;
          }
        }
        break;
    }
    if (adopted !== undefined) {
      value = adopted;
    }

    appendLog('info', `Set ${setting.label} to ${formatValue(setting, value)}`);

    if (connectedDevice.value?.key === sessionDeviceKey) {
      setSetting(key, { ...live, value, busy: false, error: undefined });
    }

    // Demo mode never re-enumerates, so none of the reconnect paths below run and
    // nothing else refreshes `inUac1` - which decides whether the Control tab
    // offers game mode or the filter and upsampling. Without this, switching the
    // mock's USB audio mode changed the setting but not the controls it governs.
    if (demoMode.value && key === 'ds3.uacMode') {
      await refreshEqState();
    }

    // Turning upsampling on turns the EQ off inside the setting's own write, so
    // the ActionBar switch has to be told.
    if (key === 'ds3.upsample' && value === true) {
      await refreshEqState();
    }

    if (restarting) {
      // A failed/unsupported re-enumeration should not arm an unrelated future
      // attachment forever.
      armReconnectFallback(10000);
    }
  } catch (error) {
    const message = errorMessage(error);
    if (restarting) {
      // The DS3 resets its USB controller immediately on SET_UAC_MODE, often
      // before the control transfer's status stage completes - so Android
      // reports Control OUT failed even when the switch succeeded and the DAC
      // is already rebooting. Keep reconnect armed and only report an error if
      // the same USB device is still attached after a short grace period.
      if (connectedDevice.value?.key !== sessionDeviceKey) {
        appendLog('info', 'The DS3 disconnected while switching USB audio mode; waiting for it to reappear.');
      } else {
        appendLog('info', 'USB audio mode transfer ended early; waiting to see if the DS3 restarts.');
        if (reconnectErrorTimer) {
          clearTimeout(reconnectErrorTimer);
        }
        reconnectErrorTimer = setTimeout(() => {
          reconnectErrorTimer = undefined;
          if (connectedDevice.value?.key === sessionDeviceKey) {
            setPendingReconnect(false);
            setSetting(key, { ...live, value: previous, busy: false, error: message });
            appendLog('error', `Writing "${setting.label}" failed: ${message}`);
          }
        }, 1500);
      }
    } else {
      setPendingReconnect(false);
      if (connectedDevice.value?.key === sessionDeviceKey) {
        setSetting(key, { ...live, value: previous, busy: false, error: message });
      }
      appendLog('error', `Writing "${setting.label}" failed: ${message}`);
    }
  }

  // Drain whatever the user did while that was in flight. Recursive rather than
  // looping so the queued write gets the whole path - adopted echo, restart
  // handling and all - and it terminates because only the newest value is kept.
  const queued = pendingWrites.get(key);
  if (queued !== undefined) {
    pendingWrites.delete(key);
    await writeSetting(key, queued);
  }
}

/** Re-read the global EQ state used by the ActionBar and EQ panel. */
export async function refreshEqState(): Promise<void> {
  const controller = ds3;
  if (!controller) {
    return;
  }

  try {
    const eq = await controller.getEqEnable();
    eqEnabled.value = eq.enabled;
    eqMode.value = eq.mode;
  } catch (error) {
    appendLog('error', `Reading EQ state failed: ${errorMessage(error)}`);
  }

  try {
    inUac1.value = (await controller.getCurrentUacMode()).mode === DS3_UAC1_MODE;
  } catch (error) {
    appendLog('error', `Reading UAC mode failed: ${errorMessage(error)}`);
  }
}

/**
 * Optimistic global EQ toggle.
 *
 * Turning the EQ on turns upsampling off first, because the DS3 cannot do both -
 * upsampling bypasses the EQ entirely. The control centre does exactly this rather
 * than leaving the two to fight:
 *
 *   U===1 && upsampleEnable && await setUpsample(0); await setEqEnable(U)
 *
 * Without it the switch goes on, the device reports the EQ enabled, and nothing
 * audibly changes - which is indistinguishable from a broken EQ.
 */
export async function writeEqEnabled(value: boolean): Promise<void> {
  const controller = ds3;
  if (!controller || inUac1.value) {
    return;
  }

  const previous = eqEnabled.value;
  eqEnabled.value = value;
  try {
    if (value && upsampleIsOn()) {
      await controller.setUpsample(false);
      appendLog('info', 'Turned upsampling off: it bypasses the EQ.');
      await refreshSetting('ds3.upsample');
    }

    const adopted = await controller.setEqEnable(value);
    eqEnabled.value = adopted.enabled;
    eqMode.value = adopted.mode;
  } catch (error) {
    eqEnabled.value = previous;
    appendLog('error', `Changing EQ failed: ${errorMessage(error)}`);
  }
}

/** Whether the device currently reports upsampling on, per the last read. */
export function upsampleIsOn(): boolean {
  const upsample = getSetting('ds3.upsample');
  return Boolean(upsample && !upsample.error && upsample.value === true);
}

export function syncEqMode(mode: number): void {
  eqMode.value = mode;
}

/** Select and re-read an EQ preset as one worker-owned settling transaction. */
export async function selectEqPreset(
  mode: number,
  bandCount: number,
): Promise<EqPresetChangeResult> {
  const controller = ds3;
  if (!controller) {
    throw new Error('The DS3 protocol is not connected');
  }
  if (!demoMode.value) {
    return worker().selectEqPresetSettled(mode, bandCount);
  }
  await controller.setEqMode(mode);
  return {
    mode: await controller.getEqMode(mode),
    bands: await controller.getEqBands(mode, bandCount),
  };
}

export function formatValue(setting: Setting, value: SettingValue): string {
  switch (setting.kind) {
    case 'switch':
      return value ? 'On' : 'Off';
    case 'slider': {
      const fmt = setting.format;
      return fmt
        ? fmt(Number(value))
        : `${Number(value).toFixed(setting.step < 1 ? 1 : 0)}${setting.unit ? ` ${setting.unit}` : ''}`;
    }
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
export async function connectDemoDevice(): Promise<boolean> {
  disconnect();
  connecting.value = true;
  lastError.value = undefined;

  try {
    connectedDevice.value = demoDevice();
    topology.value = demoTopology();
    // In-process and synchronous - there is no USB to get off the UI thread, and a
    // worker would only add a hop. `promisifyController` gives it the same async
    // shape the worker-backed controller has, so nothing above here can tell.
    ds3 = promisifyController(new MockDs3Client((message) => appendLog('info', message)));
    ds3Ready.value = true;
    isKnownDs3.value = true;
    demoMode.value = true;

    appendLog('info', 'Demo mode: simulated Fosi Audio DS3, no USB traffic.');
    await loadSettings();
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
export function disconnect(cancelReconnect = true): void {
  if (cancelReconnect) {
    setPendingReconnect(false);
  } else if (reconnectErrorTimer) {
    clearTimeout(reconnectErrorTimer);
    reconnectErrorTimer = undefined;
  }
  // A queued write belongs to the session that is ending, not the next one.
  pendingWrites.clear();
  interactionHold.clear();

  // Demo mode has no worker; the mock is dropped with the reference.
  const currentDs3 = ds3;
  ds3 = undefined;
  if (currentDs3 && demoMode.value) {
    void currentDs3.release().catch(() => undefined);
  }
  ds3Ready.value = false;
  hidClients.clear();

  // Releasing and closing happen inside the worker, in that order. Not awaited:
  // callers disconnect to tear the screen down, and the queue guarantees a later
  // `open` still runs after this.
  if (workerDeviceOpen) {
    workerDeviceOpen = false;
    workerClient
      ?.close()
      .then(() => appendLog('info', 'Closed device'))
      .catch((error: unknown) => appendLog('info', `Close failed: ${errorMessage(error)}`));
  }

  connectedDevice.value = undefined;
  topology.value = undefined;
  isKnownDs3.value = false;
  demoMode.value = false;
  eqEnabled.value = false;
  eqMode.value = 0;
  clearSettings();
  settingOrder.value = [];
}

export function activeDs3(): Ds3ControllerAsync | undefined {
  return ds3;
}

export function activeHid(): Map<number, HidClientAsync> {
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
  reconnecting: reconnecting as ReadonlyRef<boolean>,
  connectedDevice: connectedDevice as ReadonlyRef<UsbDeviceInfo | undefined>,
  topology: topology as ReadonlyRef<DeviceTopology | undefined>,
  isKnownDs3: isKnownDs3 as ReadonlyRef<boolean>,
  demoMode: demoMode as ReadonlyRef<boolean>,
  eqEnabled: eqEnabled as ReadonlyRef<boolean>,
  inUac1: inUac1 as ReadonlyRef<boolean>,
  ds3Ready: ds3Ready as ReadonlyRef<boolean>,
  eqMode: eqMode as ReadonlyRef<number>,
  settings: settings as ReadonlyRef<Record<string, LiveSetting>>,
  settingOrder: settingOrder as ReadonlyRef<string[]>,
  log: log as ReadonlyRef<LogEntry[]>,
  lastError: lastError as ReadonlyRef<string | undefined>,
};
