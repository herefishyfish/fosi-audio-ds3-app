/**
 * Android USB host backend, built on `android.hardware.usb.UsbManager`.
 *
 * Threading note: control transfers here run on the caller's thread, i.e. the
 * UI thread. That is fine for the tiny (<= 64 byte, few-millisecond) class
 * requests this app makes, and the timeouts are deliberately short so a wedged
 * device cannot freeze the app for long. Anything that needs sustained bulk
 * throughput should be moved onto a worker.
 */

import { Application, Utils } from '@nativescript/core';

import { toHex, toSigned, toUnsigned } from './bytes';
import { DIR_IN, DIR_OUT } from './constants';
import type {
  ControlTransfer,
  EndpointDirection,
  EndpointType,
  UsbAttachListener,
  UsbBackend,
  UsbConfigurationInfo,
  UsbDetachListener,
  UsbDeviceInfo,
  UsbEndpointInfo,
  UsbInterfaceInfo,
  UsbSession,
} from './types';
import { UsbError } from './types';

const PERMISSION_ACTION = 'org.nativescript.fosiaudio.USB_PERMISSION';
const DEFAULT_TIMEOUT_MS = 1000;

/** `Context.RECEIVER_NOT_EXPORTED` - our permission broadcast is app-private. */
const RECEIVER_NOT_EXPORTED = 4;
/** `Context.RECEIVER_EXPORTED` - required for the system's attach/detach broadcasts. */
const RECEIVER_EXPORTED = 2;

/** `PendingIntent.FLAG_MUTABLE`, API 31+. UsbManager fills in the result extras. */
const FLAG_MUTABLE = 1 << 25;
const FLAG_UPDATE_CURRENT = 1 << 27;

function sdkVersion(): number {
  return android.os.Build.VERSION.SDK_INT;
}

/**
 * `Application.android.registerBroadcastReceiver` accepts a receiver-flags
 * argument at runtime (see `application.android.d.ts`), but the cross-platform
 * `AndroidApplication` interface `Application.android` is typed as omits it.
 */
type RegisterReceiver = (
  intentFilter: string,
  onReceive: (context: android.content.Context, intent: android.content.Intent) => void,
  flags?: number,
) => () => void;

function registerReceiver(): RegisterReceiver {
  return Application.android.registerBroadcastReceiver.bind(
    Application.android,
  ) as unknown as RegisterReceiver;
}

function javaByteArray(data: Uint8Array): androidNative.Array<number> {
  const array = Array.create('byte', data.length) as androidNative.Array<number>;
  for (let i = 0; i < data.length; i++) {
    array[i] = toSigned(data[i]);
  }
  return array;
}

function jsByteArray(array: androidNative.Array<number>, length: number): Uint8Array {
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i++) {
    out[i] = toUnsigned(array[i]);
  }
  return out;
}

function endpointType(type: number): EndpointType {
  switch (type) {
    case android.hardware.usb.UsbConstants.USB_ENDPOINT_XFER_CONTROL:
      return 'control';
    case android.hardware.usb.UsbConstants.USB_ENDPOINT_XFER_ISOC:
      return 'isochronous';
    case android.hardware.usb.UsbConstants.USB_ENDPOINT_XFER_BULK:
      return 'bulk';
    default:
      return 'interrupt';
  }
}

function describeEndpoint(endpoint: android.hardware.usb.UsbEndpoint): UsbEndpointInfo {
  const direction: EndpointDirection =
    endpoint.getDirection() === android.hardware.usb.UsbConstants.USB_DIR_IN ? 'in' : 'out';

  return {
    address: endpoint.getAddress() & 0xff,
    number: endpoint.getEndpointNumber(),
    direction,
    type: endpointType(endpoint.getType()),
    maxPacketSize: endpoint.getMaxPacketSize(),
    interval: endpoint.getInterval(),
  };
}

function describeInterface(iface: android.hardware.usb.UsbInterface): UsbInterfaceInfo {
  const endpoints: UsbEndpointInfo[] = [];
  for (let i = 0; i < iface.getEndpointCount(); i++) {
    endpoints.push(describeEndpoint(iface.getEndpoint(i)));
  }

  return {
    id: iface.getId(),
    alternateSetting: iface.getAlternateSetting(),
    interfaceClass: iface.getInterfaceClass(),
    interfaceSubclass: iface.getInterfaceSubclass(),
    interfaceProtocol: iface.getInterfaceProtocol(),
    name: iface.getName() || undefined,
    endpoints,
  };
}

function describeConfiguration(config: android.hardware.usb.UsbConfiguration): UsbConfigurationInfo {
  const interfaces: UsbInterfaceInfo[] = [];
  for (let i = 0; i < config.getInterfaceCount(); i++) {
    interfaces.push(describeInterface(config.getInterface(i)));
  }

  return {
    id: config.getId(),
    name: config.getName() || undefined,
    // Android already reports this in mA (it doubles the raw descriptor value).
    maxPowerMilliamps: config.getMaxPower(),
    selfPowered: config.isSelfPowered(),
    remoteWakeup: config.isRemoteWakeup(),
    interfaces,
  };
}

function describeDevice(
  device: android.hardware.usb.UsbDevice,
  hasPermission: boolean,
): UsbDeviceInfo {
  const configurations: UsbConfigurationInfo[] = [];
  for (let i = 0; i < device.getConfigurationCount(); i++) {
    configurations.push(describeConfiguration(device.getConfiguration(i)));
  }

  const interfaces: UsbInterfaceInfo[] = [];
  for (let i = 0; i < device.getInterfaceCount(); i++) {
    interfaces.push(describeInterface(device.getInterface(i)));
  }

  // getSerialNumber() throws SecurityException on API 29+ without permission,
  // and several string getters can be null on cheap devices.
  let serialNumber: string | undefined;
  try {
    serialNumber = hasPermission ? device.getSerialNumber() || undefined : undefined;
  } catch {
    serialNumber = undefined;
  }

  return {
    key: device.getDeviceName(),
    deviceId: device.getDeviceId(),
    vendorId: device.getVendorId(),
    productId: device.getProductId(),
    deviceClass: device.getDeviceClass(),
    deviceSubclass: device.getDeviceSubclass(),
    deviceProtocol: device.getDeviceProtocol(),
    manufacturerName: device.getManufacturerName() || undefined,
    productName: device.getProductName() || undefined,
    serialNumber,
    version: sdkVersion() >= 23 ? device.getVersion() || undefined : undefined,
    hasPermission,
    configurations,
    interfaces,
  };
}

class AndroidUsbSession implements UsbSession {
  private claimed = new Map<number, android.hardware.usb.UsbInterface>();
  private isClosed = false;

  constructor(
    readonly device: UsbDeviceInfo,
    private nativeDevice: android.hardware.usb.UsbDevice,
    private connection: android.hardware.usb.UsbDeviceConnection,
  ) {}

  get closed(): boolean {
    return this.isClosed;
  }

  private assertOpen(): void {
    if (this.isClosed) {
      throw new UsbError('Session is closed');
    }
  }

  private findInterface(interfaceId: number): android.hardware.usb.UsbInterface {
    for (let i = 0; i < this.nativeDevice.getInterfaceCount(); i++) {
      const iface = this.nativeDevice.getInterface(i);
      if (iface.getId() === interfaceId) {
        return iface;
      }
    }
    throw new UsbError(`Device has no interface ${interfaceId}`);
  }

  private findEndpoint(address: number): android.hardware.usb.UsbEndpoint {
    for (let i = 0; i < this.nativeDevice.getInterfaceCount(); i++) {
      const iface = this.nativeDevice.getInterface(i);
      for (let e = 0; e < iface.getEndpointCount(); e++) {
        const endpoint = iface.getEndpoint(e);
        if ((endpoint.getAddress() & 0xff) === (address & 0xff)) {
          return endpoint;
        }
      }
    }
    throw new UsbError(`Device has no endpoint ${address.toString(16)}`);
  }

  rawDescriptors(): Uint8Array {
    this.assertOpen();
    const raw = this.connection.getRawDescriptors();
    if (!raw) {
      throw new UsbError('Device returned no raw descriptors');
    }
    return jsByteArray(raw, raw.length);
  }

  claimInterface(interfaceId: number, force = true): boolean {
    this.assertOpen();
    const iface = this.findInterface(interfaceId);
    const ok = this.connection.claimInterface(iface, force);
    if (ok) {
      this.claimed.set(interfaceId, iface);
    }
    return ok;
  }

  releaseInterface(interfaceId: number): boolean {
    this.assertOpen();
    const iface = this.claimed.get(interfaceId);
    if (!iface) {
      return false;
    }
    this.claimed.delete(interfaceId);
    return this.connection.releaseInterface(iface);
  }

  setAlternateSetting(interfaceId: number, alternateSetting: number): boolean {
    this.assertOpen();
    // Android exposes alternate settings as separate UsbInterface objects that
    // share a bInterfaceNumber, so pick the one with the setting we want.
    for (let i = 0; i < this.nativeDevice.getInterfaceCount(); i++) {
      const iface = this.nativeDevice.getInterface(i);
      if (iface.getId() === interfaceId && iface.getAlternateSetting() === alternateSetting) {
        return this.connection.setInterface(iface);
      }
    }
    throw new UsbError(`Interface ${interfaceId} has no alternate setting ${alternateSetting}`);
  }

  controlIn(transfer: ControlTransfer): Uint8Array {
    this.assertOpen();
    const length = transfer.length ?? 0;
    const buffer = Array.create('byte', Math.max(length, 1)) as androidNative.Array<number>;

    const read = this.connection.controlTransfer(
      transfer.requestType | DIR_IN,
      transfer.request,
      transfer.value,
      transfer.index,
      buffer,
      length,
      transfer.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );

    if (read < 0) {
      throw new UsbError(`Control IN failed (${describeTransfer(transfer)})`, transfer);
    }

    return jsByteArray(buffer, read);
  }

  controlOut(transfer: ControlTransfer): number {
    this.assertOpen();
    const data = transfer.data ?? new Uint8Array(0);
    const buffer = javaByteArray(data);

    const written = this.connection.controlTransfer(
      (transfer.requestType & ~DIR_IN) | DIR_OUT,
      transfer.request,
      transfer.value,
      transfer.index,
      buffer,
      data.length,
      transfer.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );

    if (written < 0) {
      // Only the leading bytes: these payloads are mostly zero padding, and the
      // full dump made the on-screen log unreadable.
      const preview = toHex(data.subarray(0, 8));
      const suffix = data.length > 8 ? ` ...+${data.length - 8}B` : '';
      throw new UsbError(
        `Control OUT failed (${describeTransfer(transfer)} data=[${preview}${suffix}])`,
        transfer,
      );
    }

    return written;
  }

  transferIn(endpointAddress: number, length: number, timeoutMs = DEFAULT_TIMEOUT_MS): Uint8Array {
    this.assertOpen();
    const endpoint = this.findEndpoint(endpointAddress);
    if (endpoint.getDirection() !== android.hardware.usb.UsbConstants.USB_DIR_IN) {
      throw new UsbError(`Endpoint ${endpointAddress.toString(16)} is not an IN endpoint`);
    }

    const buffer = Array.create('byte', Math.max(length, 1)) as androidNative.Array<number>;
    const read = this.connection.bulkTransfer(endpoint, buffer, length, timeoutMs);
    if (read < 0) {
      throw new UsbError(`Transfer IN on endpoint ${endpointAddress.toString(16)} failed`);
    }

    return jsByteArray(buffer, read);
  }

  transferOut(endpointAddress: number, data: Uint8Array, timeoutMs = DEFAULT_TIMEOUT_MS): number {
    this.assertOpen();
    const endpoint = this.findEndpoint(endpointAddress);
    if (endpoint.getDirection() !== android.hardware.usb.UsbConstants.USB_DIR_OUT) {
      throw new UsbError(`Endpoint ${endpointAddress.toString(16)} is not an OUT endpoint`);
    }

    const written = this.connection.bulkTransfer(endpoint, javaByteArray(data), data.length, timeoutMs);
    if (written < 0) {
      throw new UsbError(`Transfer OUT on endpoint ${endpointAddress.toString(16)} failed`);
    }

    return written;
  }

  close(): void {
    if (this.isClosed) {
      return;
    }
    this.isClosed = true;

    this.claimed.forEach((iface) => {
      try {
        this.connection.releaseInterface(iface);
      } catch {
        // Releasing a gone device throws; nothing useful to do about it.
      }
    });
    this.claimed.clear();

    try {
      this.connection.close();
    } catch {
      // Same.
    }
  }
}

function describeTransfer(transfer: ControlTransfer): string {
  const h = (v: number, w: number) => v.toString(16).toUpperCase().padStart(w, '0');
  return `bmRequestType=0x${h(transfer.requestType, 2)} bRequest=0x${h(transfer.request, 2)} wValue=0x${h(
    transfer.value,
    4,
  )} wIndex=0x${h(transfer.index, 4)}`;
}

class AndroidUsbBackend implements UsbBackend {
  private attachListeners = new Set<UsbAttachListener>();
  private detachListeners = new Set<UsbDetachListener>();
  private pendingPermission = new Map<string, (granted: boolean) => void>();
  private receiversWired = false;

  readonly available: boolean;
  readonly unavailableReason?: string;

  constructor() {
    const manager = this.tryGetManager();
    this.available = manager !== undefined;
    if (!this.available) {
      this.unavailableReason =
        'This Android device does not expose a USB host controller, so it cannot drive a USB DAC. USB OTG support is required.';
    }
  }

  private tryGetManager(): android.hardware.usb.UsbManager | undefined {
    const context = Utils.android.getApplicationContext();
    if (!context) {
      return undefined;
    }

    const hasHostFeature = context
      .getPackageManager()
      .hasSystemFeature('android.hardware.usb.host');
    if (!hasHostFeature) {
      return undefined;
    }

    const service = context.getSystemService(android.content.Context.USB_SERVICE);
    return service ? (service as android.hardware.usb.UsbManager) : undefined;
  }

  private get manager(): android.hardware.usb.UsbManager {
    const manager = this.tryGetManager();
    if (!manager) {
      throw new UsbError(this.unavailableReason ?? 'USB host is not available');
    }
    return manager;
  }

  private nativeDevice(deviceKey: string): android.hardware.usb.UsbDevice {
    const device = this.manager.getDeviceList().get(deviceKey);
    if (!device) {
      throw new UsbError(`Device ${deviceKey} is no longer attached`);
    }
    return device;
  }

  listDevices(): UsbDeviceInfo[] {
    if (!this.available) {
      return [];
    }

    const devices: UsbDeviceInfo[] = [];
    const map = this.manager.getDeviceList();
    const iterator = map.values().iterator();
    while (iterator.hasNext()) {
      const device = iterator.next() as android.hardware.usb.UsbDevice;
      devices.push(describeDevice(device, this.manager.hasPermission(device)));
    }

    // Stable ordering so the list does not shuffle between refreshes.
    return devices.sort((a, b) => a.key.localeCompare(b.key));
  }

  hasPermission(deviceKey: string): boolean {
    if (!this.available) {
      return false;
    }
    try {
      return this.manager.hasPermission(this.nativeDevice(deviceKey));
    } catch {
      return false;
    }
  }

  requestPermission(deviceKey: string): Promise<boolean> {
    const device = this.nativeDevice(deviceKey);
    if (this.manager.hasPermission(device)) {
      return Promise.resolve(true);
    }

    this.wireReceivers();

    return new Promise<boolean>((resolve) => {
      // A second request for the same device replaces the first waiter rather
      // than stacking dialogs.
      this.pendingPermission.get(deviceKey)?.(false);
      this.pendingPermission.set(deviceKey, resolve);

      const context = Utils.android.getApplicationContext();
      const intent = new android.content.Intent(PERMISSION_ACTION);
      // API 34 rejects a mutable PendingIntent built from an implicit intent,
      // so scope it to our own package.
      intent.setPackage(context.getPackageName());

      let flags = FLAG_UPDATE_CURRENT;
      if (sdkVersion() >= 31) {
        flags |= FLAG_MUTABLE;
      }

      const pending = android.app.PendingIntent.getBroadcast(context, 0, intent, flags);
      this.manager.requestPermission(device, pending);
    });
  }

  private wireReceivers(): void {
    if (this.receiversWired) {
      return;
    }
    this.receiversWired = true;

    registerReceiver()(
      PERMISSION_ACTION,
      (_context, intent) => {
        const device = intent.getParcelableExtra(
          android.hardware.usb.UsbManager.EXTRA_DEVICE,
        ) as android.hardware.usb.UsbDevice | null;
        const granted = intent.getBooleanExtra(
          android.hardware.usb.UsbManager.EXTRA_PERMISSION_GRANTED,
          false,
        );

        if (!device) {
          // Cannot tell which device this was about; fail every waiter rather
          // than leaving promises dangling forever.
          this.pendingPermission.forEach((resolve) => resolve(false));
          this.pendingPermission.clear();
          return;
        }

        const key = device.getDeviceName();
        const resolve = this.pendingPermission.get(key);
        this.pendingPermission.delete(key);
        resolve?.(granted);
      },
      RECEIVER_NOT_EXPORTED,
    );

    registerReceiver()(
      android.hardware.usb.UsbManager.ACTION_USB_DEVICE_ATTACHED,
      (_context, intent) => {
        const device = intent.getParcelableExtra(
          android.hardware.usb.UsbManager.EXTRA_DEVICE,
        ) as android.hardware.usb.UsbDevice | null;
        if (!device) {
          return;
        }
        const info = describeDevice(device, this.manager.hasPermission(device));
        this.attachListeners.forEach((listener) => listener(info));
      },
      RECEIVER_EXPORTED,
    );

    registerReceiver()(
      android.hardware.usb.UsbManager.ACTION_USB_DEVICE_DETACHED,
      (_context, intent) => {
        const device = intent.getParcelableExtra(
          android.hardware.usb.UsbManager.EXTRA_DEVICE,
        ) as android.hardware.usb.UsbDevice | null;
        if (!device) {
          return;
        }
        const key = device.getDeviceName();
        this.pendingPermission.get(key)?.(false);
        this.pendingPermission.delete(key);
        this.detachListeners.forEach((listener) => listener(key));
      },
      RECEIVER_EXPORTED,
    );
  }

  open(deviceKey: string): UsbSession {
    const device = this.nativeDevice(deviceKey);
    if (!this.manager.hasPermission(device)) {
      throw new UsbError('No permission for this device - request access first');
    }

    const connection = this.manager.openDevice(device);
    if (!connection) {
      throw new UsbError(
        'Could not open the device. Another process may hold it, or it was unplugged.',
      );
    }

    return new AndroidUsbSession(describeDevice(device, true), device, connection);
  }

  onAttach(listener: UsbAttachListener): () => void {
    this.wireReceivers();
    this.attachListeners.add(listener);
    return () => this.attachListeners.delete(listener);
  }

  onDetach(listener: UsbDetachListener): () => void {
    this.wireReceivers();
    this.detachListeners.add(listener);
    return () => this.detachListeners.delete(listener);
  }
}

export function createBackend(): UsbBackend {
  return new AndroidUsbBackend();
}
