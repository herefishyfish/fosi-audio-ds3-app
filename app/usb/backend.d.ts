/**
 * Ambient shim so `import { createBackend } from './backend'` typechecks.
 * NativeScript's webpack config picks the real `backend.android.ts` or
 * `backend.ios.ts` at build time via platform-suffix resolution.
 */
import type { UsbBackend } from './types';

export declare function createBackend(): UsbBackend;
