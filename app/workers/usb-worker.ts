/**
 * The USB worker.
 *
 * Owns the open device and every transfer to it. Nothing here touches the UI, and
 * nothing on the UI thread touches USB, so a wedged device stalls this thread
 * instead of the app.
 *
 * The protocol code itself is unchanged and still synchronous - `Ds3Client` and
 * `HidClient` run here exactly as they did on the main thread, blocking calls and
 * all, which is the point. The async surface is entirely in the proxy that talks
 * to this file, so `ds3-protocol.ts` never had to learn about threads.
 *
 * The worker opens the device itself rather than being handed a session: a
 * `UsbDeviceConnection` is a native object and cannot cross `postMessage`. That
 * works because USB permission is granted per app, not per thread - the main
 * thread still shows the consent dialog, and by the time `open` arrives here the
 * grant is already in place. Enumeration and attach/detach broadcasts also stay on
 * the main thread, since they need an Activity and a broadcast receiver.
 */

import { isDs3 } from '~/devices';
import { Ds3Client, findDs3HidInterface } from '~/devices/ds3-protocol';
import { parseTopology } from '~/usb/descriptors';
import { HidClient } from '~/usb/hid';
import type { UsbSession } from '~/usb';
import { usb } from '~/usb';
import type { OpenResult, WorkerRequest, WorkerResponse } from '~/usb/worker-protocol';
import { decodeBinary, encodeBinary } from '~/usb/worker-protocol';

declare const self: Worker & {
  onmessage: (event: { data: unknown }) => void;
  postMessage(message: unknown): void;
};

let session: UsbSession | undefined;
let ds3: Ds3Client | undefined;
const hidClients = new Map<number, HidClient>();

function post(message: WorkerResponse): void {
  self.postMessage(message);
}

function log(message: string): void {
  post({ kind: 'log', message });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function close(): void {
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
    } catch {
      // Same.
    }
    session = undefined;
  }
}

function open(deviceKey: string): OpenResult {
  close();

  const opened = usb().open(deviceKey);
  session = opened;
  log(`Opened ${opened.device.productName ?? 'device'}`);

  const raw = opened.rawDescriptors();
  log(`Read ${raw.length} bytes of descriptors`);

  const topology = parseTopology(raw);
  topology.warnings.forEach(log);

  for (const hid of topology.hidInterfaces) {
    hidClients.set(hid.interfaceNumber, HidClient.forInterface(opened, hid));
  }

  // Android does not hold the HID interface the way it holds the audio ones, so a
  // failed claim here is a real problem rather than something to work around.
  const isKnownDs3 = isDs3(opened.device, topology);
  let ds3Ready = false;

  if (isKnownDs3) {
    const hid = findDs3HidInterface(opened, topology, log);
    if (hid) {
      const client = new Ds3Client(opened, hid.interfaceNumber, log);
      if (client.claim()) {
        ds3 = client;
        ds3Ready = true;
        log(`DS3 protocol ready on HID interface ${hid.interfaceNumber}`);
      } else {
        log(`Could not claim HID interface ${hid.interfaceNumber} for the DS3 protocol`);
      }
    } else {
      log('This DS3 exposed no HID interface, so its vendor controls are unavailable.');
    }
  }

  return {
    device: opened.device,
    topology,
    isKnownDs3,
    ds3Ready,
    hidInterfaces: Array.from(hidClients.keys()),
  };
}

/**
 * `Ds3Client.send` takes a callback that fills the payload buffer, which cannot
 * cross a thread boundary - so the proxy sends the bytes instead and the callback
 * is reconstructed here.
 */
function callDs3(method: string, args: unknown[]): unknown {
  if (!ds3) {
    throw new Error('The DS3 protocol is not connected');
  }

  if (method === 'send') {
    const [command, payload] = args as [number, Uint8Array | undefined];
    return ds3.send(
      command,
      payload ? (buffer) => buffer.set(payload.subarray(0, buffer.length)) : undefined,
    );
  }

  const target = ds3 as unknown as Record<string, unknown>;
  const fn = target[method];
  if (typeof fn !== 'function') {
    throw new Error(`Unknown DS3 method "${method}"`);
  }
  return (fn as (...rest: unknown[]) => unknown).apply(ds3, args);
}

function callHid(interfaceNumber: number, method: string, args: unknown[]): unknown {
  const client = hidClients.get(interfaceNumber);
  if (!client) {
    throw new Error(`No HID client for interface ${interfaceNumber}`);
  }

  const target = client as unknown as Record<string, unknown>;
  const fn = target[method];
  if (typeof fn !== 'function') {
    throw new Error(`Unknown HID method "${method}"`);
  }
  return (fn as (...rest: unknown[]) => unknown).apply(client, args);
}

function handle(request: WorkerRequest): unknown {
  switch (request.op) {
    case 'open':
      return open(request.deviceKey);
    case 'close':
      close();
      return undefined;
    case 'ds3':
      return callDs3(request.method, decodeBinary(request.args) as unknown[]);
    case 'hid':
      return callHid(request.interfaceNumber, request.method, decodeBinary(request.args) as unknown[]);
  }
}

self.onmessage = (event) => {
  const request = event.data as WorkerRequest;
  try {
    post({ kind: 'result', id: request.id, ok: true, value: encodeBinary(handle(request)) });
  } catch (error) {
    post({ kind: 'result', id: request.id, ok: false, error: errorMessage(error) });
  }
};
