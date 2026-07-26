/**
 * Byte plumbing shared by the USB layer.
 *
 * Java `byte` is signed, so anything crossing the NativeScript bridge has to be
 * squeezed into -128..127 on the way out and widened back to 0..255 on the way in.
 */

/** Widen a signed Java byte to an unsigned 0..255 value. */
export function toUnsigned(b: number): number {
  return b & 0xff;
}

/** Narrow an unsigned 0..255 value to a signed Java byte. */
export function toSigned(b: number): number {
  const v = b & 0xff;
  return v > 127 ? v - 256 : v;
}

/** Format bytes as space-separated uppercase hex: `A1 02 00`. */
export function toHex(data: ArrayLike<number>, separator = ' '): string {
  const out: string[] = [];
  for (let i = 0; i < data.length; i++) {
    out.push(toUnsigned(data[i]).toString(16).toUpperCase().padStart(2, '0'));
  }
  return out.join(separator);
}

/** Format a number as `0x0A` style hex with `width` digits. */
export function hex(value: number, width = 2): string {
  const v = value < 0 ? value >>> 0 : value;
  return '0x' + v.toString(16).toUpperCase().padStart(width, '0');
}

/**
 * Parse a loose hex string into bytes. Accepts `A1 02`, `a1:02`, `0xA1, 0x02`
 * and `A102`. Throws on anything it cannot read as a byte.
 */
export function fromHex(text: string): Uint8Array {
  const cleaned = text
    .replace(/0[xX]/g, ' ')
    .replace(/[,:;]/g, ' ')
    .trim();

  if (cleaned.length === 0) {
    return new Uint8Array(0);
  }

  const tokens = cleaned.includes(' ') ? cleaned.split(/\s+/) : cleaned.match(/../g) ?? [];
  const out = new Uint8Array(tokens.length);

  tokens.forEach((token, i) => {
    if (!/^[0-9a-fA-F]{1,2}$/.test(token)) {
      throw new Error(`"${token}" is not a hex byte`);
    }
    out[i] = parseInt(token, 16);
  });

  return out;
}

/** Read a little-endian unsigned integer of `size` bytes at `offset`. */
export function readLE(data: ArrayLike<number>, offset: number, size: number): number {
  let value = 0;
  for (let i = 0; i < size; i++) {
    value |= toUnsigned(data[offset + i]) << (8 * i);
  }
  return value >>> 0;
}

/** Read a little-endian signed 16-bit integer at `offset`. */
export function readInt16LE(data: ArrayLike<number>, offset: number): number {
  const raw = readLE(data, offset, 2);
  return raw > 0x7fff ? raw - 0x10000 : raw;
}

/** Write a little-endian signed or unsigned 16-bit integer. */
export function writeInt16LE(value: number): Uint8Array {
  const raw = value < 0 ? value + 0x10000 : value;
  return new Uint8Array([raw & 0xff, (raw >> 8) & 0xff]);
}

/** Render a BCD-encoded version word (0x0200) as `2.00`. */
export function bcdVersion(value: number): string {
  const major = (value >> 8) & 0xff;
  const minor = (value >> 4) & 0x0f;
  const sub = value & 0x0f;
  return `${major}.${minor}${sub}`;
}
