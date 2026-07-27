/**
 * Main-thread half of the USB worker.
 *
 * Presents the worker as ordinary async objects: a `Ds3ControllerAsync` and one
 * `HidClientAsync` per HID interface, both of which forward each call and resolve
 * with whatever the worker's synchronous client returned. Callers never see a
 * message id.
 *
 * Requests are queued rather than fired concurrently. The device is a single
 * serial pipe and the worker processes messages one at a time anyway, so this
 * only makes the ordering explicit - and it means a caller that awaits its own
 * call gets the reply to *its* command, not a reply that overtook it.
 */

import type { Ds3ControllerAsync } from '~/devices/ds3-protocol';

import type { HidReportKind } from './hid';
import type {
  EqPresetChangeResult,
  GameModeChangeResult,
  HardwareStateDelta,
  OpenResult,
  WorkerRequest,
  WorkerResponse,
} from './worker-protocol';
import { decodeBinary, encodeBinary } from './worker-protocol';

/** `HidClient`, as reached from the main thread. */
export interface HidClientAsync {
  readonly interfaceNumber: number;
  claim(force?: boolean): Promise<boolean>;
  release(): Promise<void>;
  reportDescriptor(length: number): Promise<Uint8Array>;
  getReport(kind: HidReportKind, reportId: number, length: number): Promise<Uint8Array>;
  readInterrupt(timeoutMs?: number, length?: number): Promise<Uint8Array>;
  writeInterrupt(payload: Uint8Array, timeoutMs?: number): Promise<number>;
}

/**
 * `Omit` over a union collapses it to the members' common keys, which would
 * discard `deviceKey`, `method` and the rest. Distributing keeps each variant.
 */
type UnsentRequest = WorkerRequest extends infer T
  ? T extends WorkerRequest
    ? Omit<T, 'id'>
    : never
  : never;

interface Pending {
  resolve(value: unknown): void;
  reject(error: Error): void;
}

export class UsbWorkerClient {
  private worker: Worker | undefined;
  private pending = new Map<number, Pending>();
  private nextId = 1;
  /** Tail of the request queue, so calls reach the worker in the order made. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private onLog: (message: string) => void,
    private onHardwareState: (delta: HardwareStateDelta) => void,
  ) {}

  private ensureWorker(): Worker {
    if (this.worker) {
      return this.worker;
    }

    // The bundler rewrites this path; it must stay a literal.
    const worker = new Worker('~/workers/usb-worker');

    worker.onmessage = (event: { data: unknown }) => {
      const response = event.data as WorkerResponse;
      if (response.kind === 'log') {
        this.onLog(response.message);
        return;
      }
      if (response.kind === 'hardware-state') {
        this.onHardwareState(response.delta);
        return;
      }

      const pending = this.pending.get(response.id);
      if (!pending) {
        return;
      }
      this.pending.delete(response.id);

      if (response.ok) {
        pending.resolve(decodeBinary(response.value));
      } else {
        pending.reject(new Error(response.error));
      }
    };

    // A worker that dies takes every request in flight with it; failing them is
    // better than leaving the UI waiting on promises that can never settle.
    worker.onerror = (error: { message?: string }) => {
      const message = error?.message ?? 'The USB worker stopped unexpectedly';
      this.onLog(`USB worker error: ${message}`);
      this.failAll(new Error(message));
      this.worker = undefined;
    };

    this.worker = worker;
    return worker;
  }

  private failAll(error: Error): void {
    for (const pending of this.pending.values()) {
      pending.reject(error);
    }
    this.pending.clear();
  }

  private send<T>(request: UnsentRequest): Promise<T> {
    const run = () =>
      new Promise<T>((resolve, reject) => {
        const worker = this.ensureWorker();
        const id = this.nextId++;
        this.pending.set(id, {
          resolve: resolve as (value: unknown) => void,
          reject,
        });
        worker.postMessage({ ...request, id } as WorkerRequest);
      });

    // Chain onto the queue, but do not let one failure poison the next request.
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return result;
  }

  open(deviceKey: string): Promise<OpenResult> {
    return this.send<OpenResult>({ op: 'open', deviceKey });
  }

  close(): Promise<void> {
    if (!this.worker) {
      return Promise.resolve();
    }
    return this.send<void>({ op: 'close' });
  }

  setGameModeSettled(mode: number): Promise<GameModeChangeResult> {
    return this.send<GameModeChangeResult>({ op: 'ds3-game-mode', mode });
  }

  selectEqPresetSettled(mode: number, bandCount: number): Promise<EqPresetChangeResult> {
    return this.send<EqPresetChangeResult>({
      op: 'ds3-eq-preset',
      mode,
      bandCount,
    });
  }

  setLedSwitchConfirmed(enabled: boolean): Promise<boolean> {
    return this.send<boolean>({ op: 'ds3-led-switch', enabled });
  }

  /**
   * Stop the worker outright.
   *
   * Only for teardown: the device is closed first, and anything still queued is
   * failed rather than left pending forever.
   */
  terminate(): void {
    const worker = this.worker;
    this.worker = undefined;
    this.failAll(new Error('The USB worker was shut down'));
    worker?.terminate();
  }

  /** A DS3 controller whose every method is a message to the worker. */
  ds3(): Ds3ControllerAsync {
    const call = (method: string, args: unknown[]) =>
      this.send({ op: 'ds3', method, args: encodeBinary(args) as unknown[] });

    return new Proxy({} as Ds3ControllerAsync, {
      get: (_target, property: string) => (...args: unknown[]) => call(property, args),
    });
  }

  hid(interfaceNumber: number): HidClientAsync {
    const call = (method: string, args: unknown[]) =>
      this.send({ op: 'hid', interfaceNumber, method, args: encodeBinary(args) as unknown[] });

    return new Proxy({ interfaceNumber } as HidClientAsync, {
      get: (target, property: string) =>
        property === 'interfaceNumber'
          ? (target as { interfaceNumber: number }).interfaceNumber
          : (...args: unknown[]) => call(property, args),
    });
  }
}
