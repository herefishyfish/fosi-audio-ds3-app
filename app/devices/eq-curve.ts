/**
 * EQ response curve.
 *
 * The DS3's PEQ bands are biquads, so the curve the control centre draws is the
 * summed magnitude response of those filters. This computes it properly with the
 * RBJ cookbook formulas rather than drawing a spline through the band points, so
 * Q actually affects the shape.
 */

import type { Ds3EqBand } from './ds3-protocol';

/** Assumed sample rate for the response plot. Curve shape is insensitive to it. */
const SAMPLE_RATE = 48000;

/** Filter type indices that behave as peaking filters for plotting purposes. */
const FILTER_PEAKING = 2;
const FILTER_LOW_SHELF = 9;
const FILTER_HIGH_SHELF = 10;

export interface CurvePoint {
  /** Frequency in Hz. */
  x: number;
  /** Response in dB. */
  y: number;
}

/**
 * Magnitude response of one band at one frequency, in dB.
 *
 * Peaking and shelving filters get their real transfer functions; anything else
 * (bypass, pass/stop filters) contributes nothing to the plotted curve, because
 * drawing them as gain changes would be misleading.
 */
function bandGainDb(band: Ds3EqBand & { q?: number }, frequency: number): number {
  const gainDb = band.gain;
  if (gainDb === 0 || band.centerFreq <= 0) {
    return 0;
  }

  const type = band.filterType;
  if (type !== FILTER_PEAKING && type !== FILTER_LOW_SHELF && type !== FILTER_HIGH_SHELF) {
    return 0;
  }

  const q = Math.max(0.05, band.q ?? band.bandwidth ?? 0.707);
  const a = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * band.centerFreq) / SAMPLE_RATE;
  const cosW0 = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);

  let b0: number;
  let b1: number;
  let b2: number;
  let a0: number;
  let a1: number;
  let a2: number;

  if (type === FILTER_PEAKING) {
    b0 = 1 + alpha * a;
    b1 = -2 * cosW0;
    b2 = 1 - alpha * a;
    a0 = 1 + alpha / a;
    a1 = -2 * cosW0;
    a2 = 1 - alpha / a;
  } else {
    // Shelving filters share a form, differing only in sign of the cos terms.
    const sqrtA = Math.sqrt(a);
    const twoSqrtAAlpha = 2 * sqrtA * alpha;
    const sign = type === FILTER_LOW_SHELF ? 1 : -1;

    b0 = a * (a + 1 - sign * (a - 1) * cosW0 + twoSqrtAAlpha);
    b1 = 2 * a * (a - 1 - sign * (a + 1) * cosW0) * sign;
    b2 = a * (a + 1 - sign * (a - 1) * cosW0 - twoSqrtAAlpha);
    a0 = a + 1 + sign * (a - 1) * cosW0 + twoSqrtAAlpha;
    a1 = -2 * (a - 1 + sign * (a + 1) * cosW0) * sign;
    a2 = a + 1 + sign * (a - 1) * cosW0 - twoSqrtAAlpha;
  }

  // |H(e^jw)| evaluated at the plot frequency.
  const w = (2 * Math.PI * frequency) / SAMPLE_RATE;
  const cosW = Math.cos(w);
  const sinW = Math.sin(w);
  const cos2W = Math.cos(2 * w);
  const sin2W = Math.sin(2 * w);

  const numReal = b0 + b1 * cosW + b2 * cos2W;
  const numImag = -(b1 * sinW + b2 * sin2W);
  const denReal = a0 + a1 * cosW + a2 * cos2W;
  const denImag = -(a1 * sinW + a2 * sin2W);

  const numMag = Math.hypot(numReal, numImag);
  const denMag = Math.hypot(denReal, denImag);
  if (denMag === 0) {
    return 0;
  }

  return 20 * Math.log10(numMag / denMag);
}

/**
 * Summed response across the audio band, log-spaced from 20 Hz to 20 kHz.
 *
 * `preGain` is the mode's overall gain, applied as a constant offset.
 */
export function computeEqCurve(
  bands: (Ds3EqBand & { q?: number })[],
  preGain = 0,
  pointCount = 96,
): CurvePoint[] {
  const minLog = Math.log10(20);
  const maxLog = Math.log10(20000);
  const points: CurvePoint[] = [];

  for (let i = 0; i < pointCount; i++) {
    const frequency = Math.pow(10, minLog + ((maxLog - minLog) * i) / (pointCount - 1));
    let total = preGain;
    for (const band of bands) {
      total += bandGainDb(band, frequency);
    }
    points.push({ x: frequency, y: total });
  }

  return points;
}
