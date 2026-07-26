/**
 * HID transport.
 *
 * Consumer DACs that expose settings beyond the audio class (filter mode, gain
 * switch, display brightness, indicator colour...) almost always do it through
 * a vendor-defined HID interface, using GET_REPORT/SET_REPORT control requests
 * or an interrupt endpoint pair. This gives us both paths plus a report
 * descriptor fetch, which is what you need to reverse-engineer such a protocol.
 *
 * Reference: HID 1.11 spec s. 7.2 (class requests) and s. 6.2.1 (descriptors).
 */

import { hex, readLE } from './bytes';
import {
  DESC_HID_REPORT,
  DIR_IN,
  DIR_OUT,
  HID_GET_REPORT,
  HID_REPORT_FEATURE,
  HID_REPORT_INPUT,
  HID_REPORT_OUTPUT,
  HID_SET_REPORT,
  RECIPIENT_INTERFACE,
  REQ_GET_DESCRIPTOR,
  requestType,
  TYPE_CLASS,
  TYPE_STANDARD,
} from './constants';
import type { HidInterface } from './descriptors';
import type { UsbDeviceInfo, UsbSession } from './types';
import { UsbError } from './types';

export type HidReportKind = 'input' | 'output' | 'feature';

const REPORT_TYPE: Record<HidReportKind, number> = {
  input: HID_REPORT_INPUT,
  output: HID_REPORT_OUTPUT,
  feature: HID_REPORT_FEATURE,
};

export class HidClient {
  /** Interrupt IN endpoint address, when the interface has one. */
  readonly interruptIn?: number;
  /** Interrupt OUT endpoint address, when the interface has one. */
  readonly interruptOut?: number;
  /** Largest interrupt IN packet, i.e. how much to ask for on a read. */
  readonly inputPacketSize: number;

  constructor(
    private session: UsbSession,
    readonly interfaceNumber: number,
    device: UsbDeviceInfo,
  ) {
    // Android exposes each alternate setting as a separate UsbInterface sharing a
    // bInterfaceNumber, and alt 0 often has no endpoints at all. Take the entry
    // that actually has some, not merely the first match.
    const candidates = device.interfaces.filter((candidate) => candidate.id === interfaceNumber);
    const iface = candidates.find((candidate) => candidate.endpoints.length > 0) ?? candidates[0];
    const endpoints = iface?.endpoints ?? [];

    this.interruptIn = endpoints.find(
      (endpoint) => endpoint.direction === 'in' && endpoint.type === 'interrupt',
    )?.address;
    this.interruptOut = endpoints.find(
      (endpoint) => endpoint.direction === 'out' && endpoint.type === 'interrupt',
    )?.address;
    this.inputPacketSize =
      endpoints.find((endpoint) => endpoint.address === this.interruptIn)?.maxPacketSize ?? 64;
  }

  /** Build a client for a HID interface discovered in the topology. */
  static forInterface(session: UsbSession, hid: HidInterface): HidClient {
    return new HidClient(session, hid.interfaceNumber, session.device);
  }

  /** HID needs the interface claimed before the interrupt endpoints will talk. */
  claim(force = true): boolean {
    return this.session.claimInterface(this.interfaceNumber, force);
  }

  release(): void {
    this.session.releaseInterface(this.interfaceNumber);
  }

  /**
   * Fetch the report descriptor. Parsing it fully is out of scope, but having
   * the bytes is how you find out which report IDs and value ranges exist.
   */
  reportDescriptor(length: number): Uint8Array {
    return this.session.controlIn({
      requestType: requestType(DIR_IN, TYPE_STANDARD, RECIPIENT_INTERFACE),
      request: REQ_GET_DESCRIPTOR,
      value: (DESC_HID_REPORT << 8) | 0,
      index: this.interfaceNumber,
      length,
      timeoutMs: 2000,
    });
  }

  /**
   * GET_REPORT over endpoint zero.
   *
   * @param length Report size *excluding* the report ID byte the device echoes
   *               back when `reportId` is non-zero; the returned array includes it.
   */
  getReport(kind: HidReportKind, reportId: number, length: number): Uint8Array {
    return this.session.controlIn({
      requestType: requestType(DIR_IN, TYPE_CLASS, RECIPIENT_INTERFACE),
      request: HID_GET_REPORT,
      value: (REPORT_TYPE[kind] << 8) | (reportId & 0xff),
      index: this.interfaceNumber,
      length,
    });
  }

  /**
   * SET_REPORT over endpoint zero.
   *
   * For numbered reports the report ID goes in wValue, and *most* stacks also
   * expect it repeated as the first payload byte - so it is prepended by default.
   * Some firmware wants the payload without it, hence `prependReportId: false`.
   */
  setReport(
    kind: HidReportKind,
    reportId: number,
    payload: Uint8Array,
    options: { prependReportId?: boolean } = {},
  ): number {
    const prepend = options.prependReportId ?? true;
    const data =
      reportId === 0 || !prepend
        ? payload
        : Uint8Array.from([reportId & 0xff, ...Array.from(payload)]);

    return this.session.controlOut({
      requestType: requestType(DIR_OUT, TYPE_CLASS, RECIPIENT_INTERFACE),
      request: HID_SET_REPORT,
      value: (REPORT_TYPE[kind] << 8) | (reportId & 0xff),
      index: this.interfaceNumber,
      data,
    });
  }

  /** Read one input report off the interrupt IN endpoint. */
  readInterrupt(timeoutMs = 250, length = this.inputPacketSize): Uint8Array {
    if (this.interruptIn === undefined) {
      throw new UsbError(`HID interface ${this.interfaceNumber} has no interrupt IN endpoint`);
    }
    return this.session.transferIn(this.interruptIn, length, timeoutMs);
  }

  /** Write one output report to the interrupt OUT endpoint. */
  writeInterrupt(payload: Uint8Array, timeoutMs = 500): number {
    if (this.interruptOut === undefined) {
      throw new UsbError(`HID interface ${this.interfaceNumber} has no interrupt OUT endpoint`);
    }
    return this.session.transferOut(this.interruptOut, payload, timeoutMs);
  }
}

/**
 * Minimal HID report descriptor walk: enough to list the report IDs and their
 * input/output/feature sizes, which is the information you need before you can
 * usefully poke at a vendor protocol. Item semantics beyond that are left alone.
 */
export interface HidReportSummary {
  reportId: number;
  /** Payload size in bytes, excluding the report ID. */
  inputBytes: number;
  outputBytes: number;
  featureBytes: number;
  usagePage?: number;
}

export function summariseReportDescriptor(descriptor: Uint8Array): HidReportSummary[] {
  const byId = new Map<number, HidReportSummary>();
  const ensure = (id: number): HidReportSummary => {
    let summary = byId.get(id);
    if (!summary) {
      summary = { reportId: id, inputBytes: 0, outputBytes: 0, featureBytes: 0 };
      byId.set(id, summary);
    }
    return summary;
  };

  let reportId = 0;
  let reportSize = 0;
  let reportCount = 0;
  let usagePage: number | undefined;

  let offset = 0;
  while (offset < descriptor.length) {
    const prefix = descriptor[offset];

    // Long items (prefix 0xFE) are vanishingly rare and carry no report sizing.
    if (prefix === 0xfe) {
      const dataSize = descriptor[offset + 1] ?? 0;
      offset += 3 + dataSize;
      continue;
    }

    const sizeCode = prefix & 0x03;
    const dataSize = sizeCode === 3 ? 4 : sizeCode;
    const type = (prefix >> 2) & 0x03; // 0 main, 1 global, 2 local
    const tag = (prefix >> 4) & 0x0f;
    const value = dataSize > 0 ? readLE(descriptor, offset + 1, dataSize) : 0;
    offset += 1 + dataSize;

    if (type === 1) {
      // Global items: usage page (0x0), report size (0x7), report ID (0x8),
      // report count (0x9).
      if (tag === 0x0) {
        usagePage = value;
      } else if (tag === 0x7) {
        reportSize = value;
      } else if (tag === 0x8) {
        reportId = value;
      } else if (tag === 0x9) {
        reportCount = value;
      }
      continue;
    }

    if (type !== 0) {
      continue;
    }

    // Main items: input (0x8), output (0x9), feature (0xB).
    const bits = reportSize * reportCount;
    if (bits === 0) {
      continue;
    }
    const bytes = Math.ceil(bits / 8);
    const summary = ensure(reportId);
    summary.usagePage ??= usagePage;

    if (tag === 0x8) {
      summary.inputBytes += bytes;
    } else if (tag === 0x9) {
      summary.outputBytes += bytes;
    } else if (tag === 0xb) {
      summary.featureBytes += bytes;
    }
  }

  return Array.from(byId.values()).sort((a, b) => a.reportId - b.reportId);
}

/** One-line description of a report, for the console UI. */
export function describeReport(summary: HidReportSummary): string {
  const parts: string[] = [];
  if (summary.inputBytes > 0) parts.push(`in ${summary.inputBytes}B`);
  if (summary.outputBytes > 0) parts.push(`out ${summary.outputBytes}B`);
  if (summary.featureBytes > 0) parts.push(`feature ${summary.featureBytes}B`);
  const label = summary.reportId === 0 ? 'no report ID' : `report ${hex(summary.reportId)}`;
  return `${label}: ${parts.join(', ') || 'no data items'}`;
}
