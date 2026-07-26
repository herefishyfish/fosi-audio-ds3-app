/**
 * USB spec constants: chapter 9 basics plus the HID 1.11 pieces needed to talk
 * to the DS3. Audio-class constants are deliberately absent - the DS3's controls
 * are driven over its own HID protocol, not the audio class.
 */

// --- bmRequestType fields (USB 2.0 spec, table 9-2) ---

export const DIR_OUT = 0x00; // host -> device
export const DIR_IN = 0x80; // device -> host

export const TYPE_STANDARD = 0x00;
export const TYPE_CLASS = 0x20;
export const TYPE_VENDOR = 0x40;

export const RECIPIENT_DEVICE = 0x00;
export const RECIPIENT_INTERFACE = 0x01;
export const RECIPIENT_ENDPOINT = 0x02;

/** Assemble a bmRequestType byte from its three fields. */
export function requestType(direction: number, type: number, recipient: number): number {
  return (direction | type | recipient) & 0xff;
}

// --- Standard requests (USB 2.0 spec, table 9-4) ---

export const REQ_GET_DESCRIPTOR = 0x06;
export const REQ_GET_CONFIGURATION = 0x08;
export const REQ_SET_CONFIGURATION = 0x09;
export const REQ_GET_INTERFACE = 0x0a;
export const REQ_SET_INTERFACE = 0x0b;

// --- Descriptor types ---

export const DESC_DEVICE = 0x01;
export const DESC_CONFIGURATION = 0x02;
export const DESC_STRING = 0x03;
export const DESC_INTERFACE = 0x04;
export const DESC_ENDPOINT = 0x05;
export const DESC_INTERFACE_ASSOCIATION = 0x0b;
export const DESC_HID = 0x21;
export const DESC_HID_REPORT = 0x22;
export const DESC_CS_INTERFACE = 0x24;
export const DESC_CS_ENDPOINT = 0x25;

// --- Interface classes ---

export const CLASS_AUDIO = 0x01;
export const CLASS_HID = 0x03;
export const CLASS_MISC = 0xef;
export const CLASS_VENDOR = 0xff;

export const CLASS_NAMES: Record<number, string> = {
  0x00: 'Per-interface',
  0x01: 'Audio',
  0x02: 'Communications',
  0x03: 'HID',
  0x08: 'Mass storage',
  0x09: 'Hub',
  0x0a: 'CDC data',
  0x0e: 'Video',
  0xdc: 'Diagnostic',
  0xe0: 'Wireless controller',
  0xef: 'Miscellaneous',
  0xfe: 'Application specific',
  0xff: 'Vendor specific',
};

export function className(cls: number): string {
  return CLASS_NAMES[cls] ?? `Unknown (${cls})`;
}

// --- HID class (HID 1.11 spec, section 7) ---

export const HID_GET_REPORT = 0x01;
export const HID_SET_REPORT = 0x09;

export const HID_REPORT_INPUT = 0x01;
export const HID_REPORT_OUTPUT = 0x02;
export const HID_REPORT_FEATURE = 0x03;
