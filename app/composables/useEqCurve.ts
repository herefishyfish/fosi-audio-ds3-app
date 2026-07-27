import { cancelAnimationFrame, requestAnimationFrame } from '@nativescript/core/animation-frame';
import {
  computed,
  shallowRef,
  watch,
  type Ref,
  type ShallowRef,
} from 'nativescript-vue';

import type { Ds3EqBand } from '~/devices/ds3-protocol';
import { computeEqCurve, type CurvePoint } from '~/devices/eq-curve';

type CurveBand = Ds3EqBand & { q?: number };

/**
 * Coalesces live band edits and morphs whole-curve replacements.
 *
 * Slider edits publish at most once per refresh interval so chart marshalling
 * cannot block the UI thread. Preset/reload/reset replacements can explicitly
 * request an interpolated transition between the old and new curves.
 */
export function useEqCurve(
  bands: ShallowRef<CurveBand[]>,
  preGain: Ref<number>,
) {
  const REFRESH_MS = 90;
  const ANIMATION_MS = 450;

  const curveBands = shallowRef<CurveBand[]>([]);
  const curvePreGain = shallowRef(0);
  const displayCurve = shallowRef<CurvePoint[]>([]);

  let animateNext = false;
  let curveTimer: ReturnType<typeof setTimeout> | undefined;
  let curvePending = false;
  let animationFrameId: number | undefined;

  function publishSource(): void {
    curveBands.value = bands.value;
    curvePreGain.value = preGain.value;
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

  const stopSourceWatch = watch(
    [bands, preGain],
    () => scheduleUpdate(animateNext),
  );
  const curve = computed(() => computeEqCurve(curveBands.value, curvePreGain.value));

  function cancelAnimation(): void {
    if (animationFrameId !== undefined) {
      cancelAnimationFrame(animationFrameId);
      animationFrameId = undefined;
    }
  }

  function animateTo(target: CurvePoint[]): void {
    cancelAnimation();
    const from = displayCurve.value.length === target.length
      ? displayCurve.value
      : target.map((point) => ({ x: point.x, y: 0 }));
    const startedAt = Date.now();

    const step = (): void => {
      const progress = Math.min(1, (Date.now() - startedAt) / ANIMATION_MS);
      const eased = 1 - Math.pow(1 - progress, 3);
      displayCurve.value = target.map((point, index) => ({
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

  const stopCurveWatch = watch(curve, (next) => {
    if (animateNext) {
      animateNext = false;
      animateTo(next);
      return;
    }
    cancelAnimation();
    displayCurve.value = next;
  });

  function dispose(): void {
    stopSourceWatch();
    stopCurveWatch();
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
    dispose,
  };
}
