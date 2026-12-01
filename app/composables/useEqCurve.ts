import { cancelAnimationFrame, requestAnimationFrame } from '@nativescript/core/animation-frame';
import {
  ref,
  type Ref,
} from 'nativescript-vue';

import type { EqBand } from '~/devices/ds3-protocol';
import { computeEqCurve, type CurvePoint } from '~/devices/eq-curve';

/**
 * Coalesces live band edits and morphs whole-curve replacements.
 *
 * Slider edits publish at most once per refresh interval so chart marshalling
 * cannot block the UI thread. Preset/reload/reset replacements can explicitly
 * request an interpolated transition between the old and new curves.
 */
export function useEqCurve(
  bands: Ref<EqBand[]>,
  preGain: Ref<number>,
) {
  const REFRESH_MS = 90;
  const ANIMATION_MS = 450;

  const curve = ref<CurvePoint[]>([]);
  const displayCurve = ref<CurvePoint[]>([]);

  let animateNext = false;
  let curveTimer: ReturnType<typeof setTimeout> | undefined;
  let curvePending = false;
  let animationFrameId: number | undefined;

  function cancelAnimation(): void {
    if (animationFrameId !== undefined) {
      cancelAnimationFrame(animationFrameId);
      animationFrameId = undefined;
    }
  }

  function animateTo(target: CurvePoint[]): void {
    cancelAnimation();
    const from: CurvePoint[] = displayCurve.value.length === target.length
      ? displayCurve.value
      : target.map((point): CurvePoint => ({ x: point.x, y: 0 }));
    const startedAt = Date.now();

    const step = (): void => {
      const progress = Math.min(1, (Date.now() - startedAt) / ANIMATION_MS);
      const eased = 1 - Math.pow(1 - progress, 3);
      displayCurve.value = target.map((point, index): CurvePoint => ({
        x: point.x,
        y: from[index].y + (point.y - from[index].y) * eased,
      }));

      if (progress < 1) {
        animationFrameId = requestAnimationFrame(step);
      } else {
        animationFrameId = undefined;
        displayCurve.value = target;
      }
    };

    animationFrameId = requestAnimationFrame(step);
  }

  function publishSource(): void {
    const next = computeEqCurve(bands.value, preGain.value);
    curve.value = next;
    if (animateNext) {
      animateNext = false;
      animateTo(next);
      return;
    }
    cancelAnimation();
    displayCurve.value = next;
  }

  function scheduleUpdate(immediate = false): void {
    if (immediate && curveTimer) {
      clearTimeout(curveTimer);
      curveTimer = undefined;
    }
    if (curveTimer) {
      curvePending = true;
      return;
    }

    publishSource();
    curveTimer = setTimeout(() => {
      curveTimer = undefined;
      if (curvePending) {
        curvePending = false;
        scheduleUpdate();
      }
    }, REFRESH_MS);
  }

  function requestAnimation(): void {
    animateNext = true;
  }

  function sync(): void {
    scheduleUpdate(animateNext);
  }

  function dispose(): void {
    if (curveTimer) {
      clearTimeout(curveTimer);
      curveTimer = undefined;
    }
    cancelAnimation();
  }

  return {
    curve,
    displayCurve,
    requestAnimation,
    sync,
    dispose,
  };
}
