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
      worker.terminate();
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
    return new WorkerDs3Controller(this);
  }

  hid(interfaceNumber: number): HidClientAsync {
    return new WorkerHidClient(interfaceNumber, this);
  }

  callDs3<T>(method: string, args: unknown[]): Promise<T> {
    return this.send<T>({ op: 'ds3', method, args: encodeBinary(args) as unknown[] });
  }

  callHid<T>(interfaceNumber: number, method: string, args: unknown[]): Promise<T> {
    return this.send<T>({
      op: 'hid',
      interfaceNumber,
      method,
      args: encodeBinary(args) as unknown[],
    });
  }
}

class WorkerDs3Controller implements Ds3ControllerAsync {
  constructor(private readonly client: UsbWorkerClient) {}

  claim() { return this.client.callDs3<boolean>('claim', []); }
  release() { return this.client.callDs3<void>('release', []); }
  send(command: number, payload?: Uint8Array) { return this.client.callDs3<void>('send', [command, payload]); }
  receive(expectedCommand?: number) { return this.client.callDs3<Awaited<ReturnType<Ds3ControllerAsync['receive']>>>('receive', [expectedCommand]); }
  getVolume() { return this.client.callDs3<number>('getVolume', []); }
  setVolume(level: number) { return this.client.callDs3<number>('setVolume', [level]); }
  getGainMode() { return this.client.callDs3<number>('getGainMode', []); }
  setGainMode(mode: number) { return this.client.callDs3<number>('setGainMode', [mode]); }
  getFilterMode() { return this.client.callDs3<number>('getFilterMode', []); }
  setFilterMode(mode: number) { return this.client.callDs3<number>('setFilterMode', [mode]); }
  getGameMode() { return this.client.callDs3<number>('getGameMode', []); }
  setGameMode(mode: number) { return this.client.callDs3<number>('setGameMode', [mode]); }
  getUpsample() { return this.client.callDs3<boolean>('getUpsample', []); }
  setUpsample(enabled: boolean) { return this.client.callDs3<boolean>('setUpsample', [enabled]); }
  getEqEnable() { return this.client.callDs3<Awaited<ReturnType<Ds3ControllerAsync['getEqEnable']>>>('getEqEnable', []); }
  setEqEnable(enabled: boolean) { return this.client.callDs3<Awaited<ReturnType<Ds3ControllerAsync['setEqEnable']>>>('setEqEnable', [enabled]); }
  getEqModeCount() { return this.client.callDs3<Awaited<ReturnType<Ds3ControllerAsync['getEqModeCount']>>>('getEqModeCount', []); }
  getEqMode(modeIndex?: number) { return this.client.callDs3<Awaited<ReturnType<Ds3ControllerAsync['getEqMode']>>>('getEqMode', [modeIndex]); }
  setEqMode(modeIndex: number) { return this.client.callDs3<number>('setEqMode', [modeIndex]); }
  saveEqMode() { return this.client.callDs3<number>('saveEqMode', []); }
  getEqBand(modeIndex: number, bandIndex: number) { return this.client.callDs3<Awaited<ReturnType<Ds3ControllerAsync['getEqBand']>>>('getEqBand', [modeIndex, bandIndex]); }
  setEqBand(modeIndex: number, band: Parameters<Ds3ControllerAsync['setEqBand']>[1]) { return this.client.callDs3<Awaited<ReturnType<Ds3ControllerAsync['setEqBand']>>>('setEqBand', [modeIndex, band]); }
  getEqBands(modeIndex: number, count?: number) { return this.client.callDs3<Awaited<ReturnType<Ds3ControllerAsync['getEqBands']>>>('getEqBands', [modeIndex, count]); }
  resetEqBands(modeIndex: number) { return this.client.callDs3<number>('resetEqBands', [modeIndex]); }
  resetEqBandsToDefaults(modeIndex: number, count?: number) { return this.client.callDs3<Awaited<ReturnType<Ds3ControllerAsync['resetEqBandsToDefaults']>>>('resetEqBandsToDefaults', [modeIndex, count]); }
  setModeGainAndName(modeIndex: number, gain: number, name: string) { return this.client.callDs3<void>('setModeGainAndName', [modeIndex, gain, name]); }
  getSampleFormat() { return this.client.callDs3<Awaited<ReturnType<Ds3ControllerAsync['getSampleFormat']>>>('getSampleFormat', []); }
  getFirmwareVersion() { return this.client.callDs3<string>('getFirmwareVersion', []); }
  getLedStatus(ledIndex?: number) { return this.client.callDs3<Awaited<ReturnType<Ds3ControllerAsync['getLedStatus']>>>('getLedStatus', [ledIndex]); }
  getLedSwitch(ledIndex?: number) { return this.client.callDs3<number>('getLedSwitch', [ledIndex]); }
  setLedSwitch(ledIndex: number, status: number) { return this.client.callDs3<void>('setLedSwitch', [ledIndex, status]); }
  getCurrentUacMode() { return this.client.callDs3<Awaited<ReturnType<Ds3ControllerAsync['getCurrentUacMode']>>>('getCurrentUacMode', []); }
  setUacMode(mode: 0 | 1) { return this.client.callDs3<void>('setUacMode', [mode]); }
  reboot() { return this.client.callDs3<void>('reboot', []); }
  readAll() { return this.client.callDs3<Awaited<ReturnType<Ds3ControllerAsync['readAll']>>>('readAll', []); }
}

class WorkerHidClient implements HidClientAsync {
  constructor(
    readonly interfaceNumber: number,
    private readonly client: UsbWorkerClient,
  ) {}

  claim(force?: boolean) { return this.client.callHid<boolean>(this.interfaceNumber, 'claim', [force]); }
  release() { return this.client.callHid<void>(this.interfaceNumber, 'release', []); }
  reportDescriptor(length: number) { return this.client.callHid<Uint8Array>(this.interfaceNumber, 'reportDescriptor', [length]); }
  getReport(kind: HidReportKind, reportId: number, length: number) { return this.client.callHid<Uint8Array>(this.interfaceNumber, 'getReport', [kind, reportId, length]); }
  readInterrupt(timeoutMs?: number, length?: number) { return this.client.callHid<Uint8Array>(this.interfaceNumber, 'readInterrupt', [timeoutMs, length]); }
  writeInterrupt(payload: Uint8Array, timeoutMs?: number) { return this.client.callHid<number>(this.interfaceNumber, 'writeInterrupt', [payload, timeoutMs]); }
}
