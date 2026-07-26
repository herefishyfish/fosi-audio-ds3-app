/**
 * Platform-agnostic USB host surface.
 *
 * Everything above this file (descriptor parsing, the audio class client, the
 * device profiles, the UI) talks only to these interfaces, so the Android
 * `UsbManager` specifics stay in one place and iOS/preview can supply a stub
 * that honestly reports "not available here".
 */

export type EndpointDirection = 'in' | 'out';
export type EndpointType = 'control' | 'isochronous' | 'bulk' | 'interrupt';

export interface UsbEndpointInfo {
  /** bEndpointAddress, including the direction bit. */
  address: number;
  /** Endpoint number without the direction bit. */
  number: number;
  direction: EndpointDirection;
  type: EndpointType;
  maxPacketSize: number;
  /** bInterval, in frames/microframes depending on speed. */
  interval: number;
}

export interface UsbInterfaceInfo {
  /** bInterfaceNumber. */
  id: number;
  /** bAlternateSetting. */
  alternateSetting: number;
  interfaceClass: number;
  interfaceSubclass: number;
  interfaceProtocol: number;
  /** iInterface string, when the device bothers to supply one. */
  name?: string;
  endpoints: UsbEndpointInfo[];
}

export interface UsbConfigurationInfo {
  id: number;
  name?: string;
  /** Already doubled into milliamps by the platform layer. */
  maxPowerMilliamps: number;
  selfPowered: boolean;
  remoteWakeup: boolean;
  interfaces: UsbInterfaceInfo[];
}

export interface UsbDeviceInfo {
  /**
   * Stable-for-this-attachment identifier. On Android this is the
   * `/dev/bus/usb/...` device name, which is what `UsbManager` keys its map by.
   */
  key: string;
  deviceId: number;
  vendorId: number;
  productId: number;
  deviceClass: number;
  deviceSubclass: number;
  deviceProtocol: number;
  manufacturerName?: string;
  productName?: string;
  serialNumber?: string;
  /** Device release version, e.g. `1.00`. */
  version?: string;
  /** True when the user has already granted us access to this device. */
  hasPermission: boolean;
  configurations: UsbConfigurationInfo[];
  /** Interfaces of the active configuration, flattened for convenience. */
  interfaces: UsbInterfaceInfo[];
}

/** A control transfer, described the way the USB spec describes it. */
export interface ControlTransfer {
  /** bmRequestType - build it with `requestType()` from `constants.ts`. */
  requestType: number;
  /** bRequest. */
  request: number;
  /** wValue. */
  value: number;
  /** wIndex. */
  index: number;
  /** Payload for OUT transfers. */
  data?: Uint8Array;
  /** Bytes to read for IN transfers. */
  length?: number;
  timeoutMs?: number;
}

/** An open handle on a device. Always `close()` it - Android leaks the fd otherwise. */
export interface UsbSession {
  readonly device: UsbDeviceInfo;

  /**
   * The full configuration descriptor blob as the device reported it, including
   * every class-specific descriptor Android's object model throws away.
   */
  rawDescriptors(): Uint8Array;

  /**
   * Take an interface. `force` detaches whatever kernel driver already holds it,
   * which is normally required for the audio interfaces of a device Android has
   * already latched onto as a sound card.
   */
  claimInterface(interfaceId: number, force?: boolean): boolean;
  releaseInterface(interfaceId: number): boolean;
  /** Select an alternate setting on a claimed interface. */
  setAlternateSetting(interfaceId: number, alternateSetting: number): boolean;

  /** Device-to-host control transfer. Returns the bytes actually read. */
  controlIn(transfer: ControlTransfer): Uint8Array;
  /** Host-to-device control transfer. Returns the byte count the device accepted. */
  controlOut(transfer: ControlTransfer): number;

  /** Read from a bulk or interrupt IN endpoint. */
  transferIn(endpointAddress: number, length: number, timeoutMs?: number): Uint8Array;
  /** Write to a bulk or interrupt OUT endpoint. */
  transferOut(endpointAddress: number, data: Uint8Array, timeoutMs?: number): number;

  readonly closed: boolean;
  close(): void;
}

export type UsbAttachListener = (device: UsbDeviceInfo) => void;
export type UsbDetachListener = (deviceKey: string) => void;

export interface UsbBackend {
  /** False on platforms or hardware without USB host support. */
  readonly available: boolean;
  /** Human-readable explanation when `available` is false. */
  readonly unavailableReason?: string;

  listDevices(): UsbDeviceInfo[];
  hasPermission(deviceKey: string): boolean;
  /** Shows the system consent dialog. Resolves false if the user declines. */
  requestPermission(deviceKey: string): Promise<boolean>;
  open(deviceKey: string): UsbSession;

  onAttach(listener: UsbAttachListener): () => void;
  onDetach(listener: UsbDetachListener): () => void;
}

/** Thrown for anything the USB stack rejects, with the failing transfer attached. */
export class UsbError extends Error {
  constructor(
    message: string,
    readonly transfer?: ControlTransfer,
  ) {
    super(message);
    this.name = 'UsbError';
  }
}
