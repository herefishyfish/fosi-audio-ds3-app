import { createBackend } from './backend';
import type { UsbBackend } from './types';

let backend: UsbBackend | undefined;

/** The process-wide USB backend. Created lazily so imports stay side-effect free. */
export function usb(): UsbBackend {
  backend ??= createBackend();
  return backend;
}

export * from './types';
export * from './constants';
export * from './bytes';
export * from './descriptors';
export * from './hid';
