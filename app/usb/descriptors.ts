/**
 * Descriptor parsing.
 *
 * Android's `UsbDevice` object model discards class-specific descriptors, so we
 * re-parse the raw configuration blob from `UsbDeviceConnection.getRawDescriptors()`
 * ourselves. Two things depend on it:
 *
 *  - finding the DS3's HID interface and its report descriptor length, which is
 *    how `Ds3Client` gets attached;
 *  - the Topology screen, which shows the descriptor tree when a device does not
 *    behave as expected.
 *
 * Reference: USB 2.0 spec ch. 9, HID 1.11 spec s. 6.2.1.
 */

import { bcdVersion, hex, readLE, toHex } from './bytes';
import {
  className,
  DESC_CONFIGURATION,
  DESC_CS_ENDPOINT,
  DESC_CS_INTERFACE,
  DESC_DEVICE,
  DESC_ENDPOINT,
  DESC_HID,
  DESC_INTERFACE,
  DESC_INTERFACE_ASSOCIATION,
} from './constants';

/** One raw descriptor as it appeared in the blob. */
export interface RawDescriptor {
  offset: number;
  length: number;
  type: number;
  data: Uint8Array;
}

export interface HidInterface {
  interfaceNumber: number;
  hidVersion: string;
  /** Length of the report descriptor, for a GET_DESCRIPTOR fetch. */
  reportDescriptorLength: number;
}

export interface DescribedDescriptor {
  offset: number;
  type: number;
  typeName: string;
  /** Nesting level for the tree view. */
  depth: number;
  summary: string;
  details: string[];
  hexBytes: string;
}

/** What we learned from the descriptors. */
export interface DeviceTopology {
  hidInterfaces: HidInterface[];
  /** Flat descriptor list with readable summaries, for the inspector. */
  descriptors: DescribedDescriptor[];
  /** Non-fatal parse complaints. */
  warnings: string[];
}

/** Split a descriptor blob into its TLV entries. */
export function splitDescriptors(blob: Uint8Array): RawDescriptor[] {
  const out: RawDescriptor[] = [];
  let offset = 0;

  while (offset + 2 <= blob.length) {
    const length = blob[offset];
    const type = blob[offset + 1];

    // A zero length would spin forever; a length past the end is truncated data.
    if (length < 2 || offset + length > blob.length) {
      break;
    }

    out.push({ offset, length, type, data: blob.subarray(offset, offset + length) });
    offset += length;
  }

  return out;
}

function descriptorTypeName(type: number): string {
  switch (type) {
    case DESC_DEVICE:
      return 'Device';
    case DESC_CONFIGURATION:
      return 'Configuration';
    case 0x03:
      return 'String';
    case DESC_INTERFACE:
      return 'Interface';
    case DESC_ENDPOINT:
      return 'Endpoint';
    case DESC_INTERFACE_ASSOCIATION:
      return 'Interface association';
    case DESC_HID:
      return 'HID';
    case DESC_CS_INTERFACE:
      return 'Class-specific interface';
    case DESC_CS_ENDPOINT:
      return 'Class-specific endpoint';
    default:
      return `Type ${hex(type)}`;
  }
}

const ENDPOINT_TYPE_NAMES = ['Control', 'Isochronous', 'Bulk', 'Interrupt'];

/**
 * Walk the raw descriptor blob.
 *
 * The walk is stateful: a HID descriptor has no interface number of its own, so
 * it belongs to the most recent interface descriptor.
 */
export function parseTopology(blob: Uint8Array): DeviceTopology {
  const topology: DeviceTopology = {
    hidInterfaces: [],
    descriptors: [],
    warnings: [],
  };

  let currentInterfaceNumber = -1;

  for (const descriptor of splitDescriptors(blob)) {
    const d = descriptor.data;
    const described: DescribedDescriptor = {
      offset: descriptor.offset,
      type: descriptor.type,
      typeName: descriptorTypeName(descriptor.type),
      depth: 0,
      summary: '',
      details: [],
      hexBytes: toHex(d),
    };

    switch (descriptor.type) {
      case DESC_DEVICE: {
        described.summary = `USB ${bcdVersion(readLE(d, 2, 2))} device, class ${className(d[4])}`;
        described.details = [
          `bDeviceClass ${hex(d[4])} (${className(d[4])})`,
          `bDeviceSubClass ${hex(d[5])}`,
          `bDeviceProtocol ${hex(d[6])}`,
          `idVendor ${hex(readLE(d, 8, 2), 4)}`,
          `idProduct ${hex(readLE(d, 10, 2), 4)}`,
          `bcdDevice ${bcdVersion(readLE(d, 12, 2))}`,
          `bNumConfigurations ${d[17]}`,
        ];
        break;
      }

      case DESC_CONFIGURATION: {
        described.summary = `Configuration ${d[5]}, ${d[4]} interfaces, ${d[8] * 2} mA`;
        described.details = [
          `wTotalLength ${readLE(d, 2, 2)}`,
          `bNumInterfaces ${d[4]}`,
          `bmAttributes ${hex(d[7])}${(d[7] & 0x40) !== 0 ? ' self-powered' : ' bus-powered'}`,
          `bMaxPower ${d[8] * 2} mA`,
        ];
        break;
      }

      case DESC_INTERFACE_ASSOCIATION: {
        described.depth = 1;
        described.summary = `Groups interfaces ${d[2]}..${d[2] + d[3] - 1} as ${className(d[4])}`;
        described.details = [
          `bFirstInterface ${d[2]}`,
          `bInterfaceCount ${d[3]}`,
          `bFunctionClass ${hex(d[4])} (${className(d[4])})`,
        ];
        break;
      }

      case DESC_INTERFACE: {
        currentInterfaceNumber = d[2];
        described.depth = 1;
        described.summary = `Interface ${currentInterfaceNumber} alt ${d[3]}: ${className(d[5])}, ${d[4]} endpoints`;
        described.details = [
          `bInterfaceNumber ${currentInterfaceNumber}`,
          `bAlternateSetting ${d[3]}`,
          `bNumEndpoints ${d[4]}`,
          `bInterfaceClass ${hex(d[5])} (${className(d[5])})`,
          `bInterfaceSubClass ${hex(d[6])}`,
          `bInterfaceProtocol ${hex(d[7])}`,
        ];
        break;
      }

      case DESC_ENDPOINT: {
        const address = d[2];
        const attributes = d[3];
        const type = ENDPOINT_TYPE_NAMES[attributes & 0x03];
        const direction = (address & 0x80) !== 0 ? 'IN' : 'OUT';

        described.depth = 2;
        described.summary = `Endpoint ${hex(address)} ${direction} ${type}, ${readLE(d, 4, 2)} byte packets`;
        described.details = [
          `bEndpointAddress ${hex(address)} (${direction} ep ${address & 0x0f})`,
          `bmAttributes ${hex(attributes)} (${type})`,
          `wMaxPacketSize ${readLE(d, 4, 2)}`,
          `bInterval ${d[6]}`,
        ];
        break;
      }

      case DESC_HID: {
        described.depth = 2;
        const reportLength = d.length >= 9 ? readLE(d, 7, 2) : 0;
        described.summary = `HID ${bcdVersion(readLE(d, 2, 2))}, report descriptor ${reportLength} bytes`;
        described.details = [
          `bcdHID ${bcdVersion(readLE(d, 2, 2))}`,
          `bNumDescriptors ${d[5]}`,
          `wDescriptorLength ${reportLength}`,
        ];

        if (currentInterfaceNumber >= 0) {
          topology.hidInterfaces.push({
            interfaceNumber: currentInterfaceNumber,
            hidVersion: bcdVersion(readLE(d, 2, 2)),
            reportDescriptorLength: reportLength,
          });
        }
        break;
      }

      default: {
        described.depth = 2;
        described.summary = `${descriptor.length} byte descriptor of type ${hex(descriptor.type)}`;
        break;
      }
    }

    topology.descriptors.push(described);
  }

  if (topology.hidInterfaces.length === 0) {
    topology.warnings.push(
      'No HID interface found. The DS3 exposes its controls over HID, so nothing can be driven without one.',
    );
  }

  return topology;
}
