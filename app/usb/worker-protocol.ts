/**
 * Message shapes shared by the USB worker and its main-thread client.
 *
 * WHY A WORKER AT ALL
 *
 * Android's `controlTransfer` is blocking, and this protocol is chatty: reading a
 * 32-band custom EQ preset is ~35 round trips at up to a second of timeout each.
 * On the UI thread that is a visibly frozen app, so every transfer now happens on
 * a worker and the UI keeps its optimistic values until the device answers.
 *
 * WHY THE ODD BINARY ENCODING
 *
 * A NativeScript worker is a separate JS VM. Nothing native crosses `postMessage`
 * - a `UsbDeviceConnection` cannot be handed over, which is why the worker opens
 * the device itself rather than being passed an open session. What does cross is
 * cloned, and typed arrays do not survive that intact, so `Uint8Array` is tagged
 * and rebuilt explicitly. Payloads here are tens of bytes, so the cost is noise.
 */

import type { DeviceTopology } from './descriptors';
import type { UsbDeviceInfo } from './types';

/** What `open` learned about the device, all of it plain cloneable data. */
export interface OpenResult {
  device: UsbDeviceInfo;
  topology: DeviceTopology;
  /** Whether the device matched the DS3 profile. */
  isKnownDs3: boolean;
  /** Whether the DS3 HID interface was found *and* claimed. */
  ds3Ready: boolean;
  /** HID interface numbers the worker holds a client for. */
  hidInterfaces: number[];
}

export type WorkerRequest =
  | { id: number; op: 'open'; deviceKey: string }
  | { id: number; op: 'close' }
  | { id: number; op: 'ds3'; method: string; args: unknown[] }
  | { id: number; op: 'hid'; interfaceNumber: number; method: string; args: unknown[] };

export type WorkerResponse =
  | { kind: 'result'; id: number; ok: true; value: unknown }
  | { kind: 'result'; id: number; ok: false; error: string }
  /** Narration from inside the worker, replayed into the store's log. */
  | { kind: 'log'; message: string };

/** Marker for a `Uint8Array` that has been flattened for `postMessage`. */
interface EncodedBytes {
  $bytes: number[];
}

function isEncodedBytes(value: unknown): value is EncodedBytes {
  return typeof value === 'object' && value !== null && Array.isArray((value as EncodedBytes).$bytes);
}

/** Replace every `Uint8Array` in a value with its tagged form, recursively. */
export function encodeBinary(value: unknown): unknown {
  if (value instanceof Uint8Array) {
    return { $bytes: Array.from(value) } satisfies EncodedBytes;
  }
  if (Array.isArray(value)) {
    return value.map(encodeBinary);
  }
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      out[key] = encodeBinary(entry);
    }
    return out;
  }
  return value;
}

/** Inverse of `encodeBinary`. */
export function decodeBinary(value: unknown): unknown {
  if (isEncodedBytes(value)) {
    return Uint8Array.from(value.$bytes);
  }
  if (Array.isArray(value)) {
    return value.map(decodeBinary);
  }
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      out[key] = decodeBinary(entry);
    }
    return out;
  }
  return value;
}
