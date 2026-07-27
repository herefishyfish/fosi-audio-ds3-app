/**
 * EQ response curve.
 *
 * The DS3's PEQ bands are biquads, so the curve the control centre draws is the
 * summed magnitude response of those filters. This computes it properly with the
 * RBJ cookbook formulas rather than drawing a spline through the band points, so
 * Q actually affects the shape.
 *
 * PERFORMANCE
 *
 * A 32-band custom preset evaluated over 96 points is ~3000 filter evaluations,
 * recomputed on every slider tick. Three things keep that cheap:
 *
 *   - Biquad coefficients depend only on the band, so they are computed once per
 *     band rather than once per point.
 *   - The frequency grid and its trig terms depend only on the point count, so
 *     they are built once and cached.
 *   - Bands that cannot contribute (no gain, or a filter type we do not plot) are
 *     dropped before the inner loop, which is most of them on a typical preset.
 */

import type { Ds3EqBand } from './ds3-protocol';

/** Assumed sample rate for the response plot. Curve shape is insensitive to it. */
const SAMPLE_RATE = 48000;

/** Filter type indices that behave as peaking filters for plotting purposes. */
const FILTER_PEAKING = 2;
const FILTER_LOW_SHELF = 9;
const FILTER_HIGH_SHELF = 10;

/** Points across the audio band. Enough for a smooth curve at chart resolution. */
export const CURVE_POINT_COUNT = 96;

export interface CurvePoint {
  /** Frequency in Hz. */
  x: number;
  /** Response in dB. */
  y: number;
}

/** One band's transfer function, in the form the inner loop wants it. */
interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a0: number;
  a1: number;
  a2: number;
}

/**
 * Log-spaced plot frequencies and the trig terms of z^-1 and z^-2 at each.
 *
 * These depend on nothing but the point count, so they survive across calls -
 * which is what takes the sin/cos work out of the per-edit path entirely.
 */
interface FrequencyGrid {
  frequencies: Float64Array;
  cosW: Float64Array;
  sinW: Float64Array;
  cos2W: Float64Array;
  sin2W: Float64Array;
}

const grids = new Map<number, FrequencyGrid>();

function frequencyGrid(pointCount: number): FrequencyGrid {
  const cached = grids.get(pointCount);
  if (cached) {
    return cached;
  }

  const minLog = Math.log10(20);
  const maxLog = Math.log10(20000);

  const grid: FrequencyGrid = {
    frequencies: new Float64Array(pointCount),
    cosW: new Float64Array(pointCount),
    sinW: new Float64Array(pointCount),
    cos2W: new Float64Array(pointCount),
    sin2W: new Float64Array(pointCount),
  };

  for (let i = 0; i < pointCount; i++) {
    const frequency = Math.pow(10, minLog + ((maxLog - minLog) * i) / (pointCount - 1));
    const w = (2 * Math.PI * frequency) / SAMPLE_RATE;
    grid.frequencies[i] = frequency;
    grid.cosW[i] = Math.cos(w);
    grid.sinW[i] = Math.sin(w);
    grid.cos2W[i] = Math.cos(2 * w);
    grid.sin2W[i] = Math.sin(2 * w);
  }

  grids.set(pointCount, grid);
  return grid;
}

/**
 * Coefficients for one band, or `undefined` when it cannot affect the curve.
 *
 * Anything that is not a peaking or shelving filter (bypass, pass/stop filters)
 * contributes nothing to the plotted curve, because drawing those as gain changes
 * would be misleading.
 */
function biquadFor(band: Ds3EqBand & { q?: number }): Biquad | undefined {
  const gainDb = band.gain;
  if (gainDb === 0 || band.centerFreq <= 0) {
    return undefined;
  }

  const type = band.filterType;
  if (type !== FILTER_PEAKING && type !== FILTER_LOW_SHELF && type !== FILTER_HIGH_SHELF) {
    return undefined;
  }

  const q = Math.max(0.05, band.q ?? band.bandwidth ?? 0.707);
  const a = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * band.centerFreq) / SAMPLE_RATE;
  const cosW0 = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);

  if (type === FILTER_PEAKING) {
    return {
      b0: 1 + alpha * a,
      b1: -2 * cosW0,
      b2: 1 - alpha * a,
      a0: 1 + alpha / a,
      a1: -2 * cosW0,
      a2: 1 - alpha / a,
    };
  }

  // Shelving filters share a form, differing only in sign of the cos terms.
  const sqrtA = Math.sqrt(a);
  const twoSqrtAAlpha = 2 * sqrtA * alpha;
  const sign = type === FILTER_LOW_SHELF ? 1 : -1;

  return {
    b0: a * (a + 1 - sign * (a - 1) * cosW0 + twoSqrtAAlpha),
    b1: 2 * a * (a - 1 - sign * (a + 1) * cosW0) * sign,
    b2: a * (a + 1 - sign * (a - 1) * cosW0 - twoSqrtAAlpha),
    a0: a + 1 + sign * (a - 1) * cosW0 + twoSqrtAAlpha,
    a1: -2 * (a - 1 + sign * (a + 1) * cosW0) * sign,
    a2: a + 1 + sign * (a - 1) * cosW0 - twoSqrtAAlpha,
  };
}

/**
 * Summed response across the audio band, log-spaced from 20 Hz to 20 kHz.
 *
 * `preGain` is the mode's overall gain, applied as a constant offset.
 */
export function computeEqCurve(
  bands: (Ds3EqBand & { q?: number })[],
  preGain = 0,
  pointCount = CURVE_POINT_COUNT,
): CurvePoint[] {
  const grid = frequencyGrid(pointCount);

  const filters: Biquad[] = [];
  for (const band of bands) {
    const biquad = biquadFor(band);
    if (biquad) {
      filters.push(biquad);
    }
  }

  const points: CurvePoint[] = new Array(pointCount);

  for (let i = 0; i < pointCount; i++) {
    const cosW = grid.cosW[i];
    const sinW = grid.sinW[i];
    const cos2W = grid.cos2W[i];
    const sin2W = grid.sin2W[i];

    let total = preGain;

    for (let f = 0; f < filters.length; f++) {
      const { b0, b1, b2, a0, a1, a2 } = filters[f];

      // |H(e^jw)| at this plot frequency. Squared magnitudes go straight into
      // 10*log10 rather than through two square roots and 20*log10.
      const numReal = b0 + b1 * cosW + b2 * cos2W;
      const numImag = -(b1 * sinW + b2 * sin2W);
      const denReal = a0 + a1 * cosW + a2 * cos2W;
      const denImag = -(a1 * sinW + a2 * sin2W);

      const numSquared = numReal * numReal + numImag * numImag;
      const denSquared = denReal * denReal + denImag * denImag;
      if (denSquared !== 0) {
        total += 10 * Math.log10(numSquared / denSquared);
      }
    }

    points[i] = { x: grid.frequencies[i], y: total };
  }

  return points;
}

/** Loudest point of a curve, for the one-line summary under the chart. */
export function curvePeak(points: CurvePoint[]): CurvePoint | undefined {
  let peak: CurvePoint | undefined;
  for (let i = 0; i < points.length; i++) {
    if (!peak || Math.abs(points[i].y) > Math.abs(peak.y)) {
      peak = points[i];
    }
  }
  return peak;
}
