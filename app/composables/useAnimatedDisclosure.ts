import { Utils, type EventData, type View } from '@nativescript/core';
import { cancelAnimationFrame, requestAnimationFrame } from '@nativescript/core/animation-frame';
import { onUnmounted, ref } from 'nativescript-vue';

interface AnimatedDisclosureOptions {
  bodyId: () => string;
  initiallyExpanded?: boolean;
  openDuration?: number;
  closeDuration?: number;
}

/**
 * Lazy, retained disclosure state for native layouts.
 *
 * The body is created on first use and retained thereafter. Height is animated
 * with real frame callbacks because NativeScript's built-in View animation does
 * not tween layout dimensions.
 */
export function useAnimatedDisclosure(options: AnimatedDisclosureOptions) {
  const expanded = ref(options.initiallyExpanded ?? false);
  const mounted = ref(options.initiallyExpanded ?? false);
  const openDuration = options.openDuration ?? 180;
  const closeDuration = options.closeDuration ?? 140;

  let bodyView: View | undefined;
  let naturalHeight = 0;
  let animationFrameId: number | undefined;
  let animationEpoch = 0;
  let closing = false;

  function cancelAnimation(): void {
    animationEpoch += 1;
    if (animationFrameId !== undefined) {
      cancelAnimationFrame(animationFrameId);
      animationFrameId = undefined;
    }
  }

  function animateHeight(
    view: View,
    from: number,
    to: number,
    duration: number,
    opening: boolean,
    onComplete?: () => void,
  ): void {
    cancelAnimation();
    const epoch = animationEpoch;
    const startedAt = Date.now();
    const fromOpacity = opening && from === 0 ? 0 : view.opacity;
    const toOpacity = opening ? 1 : 0;

    view.height = from;
    view.opacity = fromOpacity;

    const step = (): void => {
      if (animationEpoch !== epoch) {
        return;
      }
      const progress = Math.min(1, (Date.now() - startedAt) / duration);
      const eased = opening
        ? 1 - Math.pow(1 - progress, 3)
        : progress * progress;
      view.height = from + (to - from) * eased;
      view.opacity = fromOpacity + (toOpacity - fromOpacity) * progress;

      if (progress < 1) {
        animationFrameId = requestAnimationFrame(step);
        return;
      }

      animationFrameId = undefined;
      view.opacity = toOpacity;
      if (opening) {
        view.height = 'auto';
      }
      onComplete?.();
    };

    animationFrameId = requestAnimationFrame(step);
  }

  function onBodyLoaded(event: EventData): void {
    const view = event.object as View;
    bodyView = view;
    closing = false;
    view.height = 0;
    view.opacity = 0;
    view.visibility = 'visible';

    if (!expanded.value) {
      return;
    }

    // Android fires loaded before width is available. Keep the body in its
    // closed state for that first layout, then measure its auto height
    // synchronously so it never renders fully open before the tween starts.
    animationFrameId = requestAnimationFrame(() => {
      animationFrameId = undefined;
      if (bodyView !== view) {
        return;
      }

      const width = view.getMeasuredWidth()
        || (view.parent as View | undefined)?.getMeasuredWidth()
        || Utils.layout.toDevicePixels(view.getActualSize().width);
      view.height = 'auto';
      view.measure(
        Utils.layout.makeMeasureSpec(width, Utils.layout.EXACTLY),
        Utils.layout.makeMeasureSpec(0, Utils.layout.UNSPECIFIED),
      );
      naturalHeight = Math.max(
        view.getActualSize().height,
        Utils.layout.toDeviceIndependentPixels(view.getMeasuredHeight()),
      );
      view.height = 0;
      view.opacity = 0;

      if (naturalHeight > 0) {
        animateHeight(view, 0, naturalHeight, openDuration, true);
      } else {
        view.height = 'auto';
        view.opacity = 1;
      }
    });
  }

  function onBodyUnloaded(event: EventData): void {
    if (bodyView === event.object) {
      bodyView = undefined;
    }
    cancelAnimation();
  }

  function close(view: View): void {
    closing = true;
    const from = view.getActualSize().height;
    naturalHeight = from;
    animateHeight(view, from, 0, closeDuration, false, () => {
      if (!closing) {
        return;
      }
      closing = false;
      expanded.value = false;
      view.height = 0;
      view.visibility = 'collapse';
    });
  }

  function toggle(event: EventData): void {
    const header = event.object as View;
    const card = header.parent as View;
    const view = bodyView ?? card.getViewById<View>(options.bodyId());

    if (closing) {
      closing = false;
      if (view) {
        view.visibility = 'visible';
        animateHeight(view, view.getActualSize().height, naturalHeight, openDuration, true);
      }
      return;
    }

    if (expanded.value) {
      if (view) {
        close(view);
      } else {
        expanded.value = false;
      }
      return;
    }

    expanded.value = true;
    if (!mounted.value) {
      mounted.value = true;
      return;
    }

    if (view) {
      view.visibility = 'visible';
      if (naturalHeight > 0) {
        animateHeight(view, 0, naturalHeight, openDuration, true);
      } else {
        view.height = 'auto';
        view.opacity = 1;
      }
    }
  }

  onUnmounted(cancelAnimation);

  return {
    expanded,
    mounted,
    onBodyLoaded,
    onBodyUnloaded,
    toggle,
  };
}
