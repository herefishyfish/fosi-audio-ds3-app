<template>
  <Switch
    width="52"
    height="26"
    :checked="checked"
    :isEnabled="isEnabled"
    :color="isAndroid ? undefined : color"
    @loaded="onLoaded"
    @checkedChange="onNativeChange"
  />
</template>

<script setup lang="ts">
import {
  Color,
  Utils,
  isAndroid,
  type EventData,
  type Switch as NativeScriptSwitch,
} from '@nativescript/core';
import { watch } from 'nativescript-vue';

const props = withDefaults(defineProps<{
  checked: boolean;
  isEnabled?: boolean;
  color?: string;
}>(), {
  isEnabled: true,
  color: '#FF4D00',
});

const emit = defineEmits<{
  (event: 'checkedChange', value: { value: boolean }): void;
}>();

const OFF_TRACK = new Color('#383838').argb;
let androidView: android.widget.Switch | undefined;
let trackAnimator: android.animation.ValueAnimator | undefined;
let currentTrackColor = OFF_TRACK;

/**
 * Keep the real android.widget.Switch and replace only its native drawables.
 * The XML selectors handle checked and disabled colours; Android continues to
 * own touch handling, accessibility and thumb positioning.
 */
function onLoaded(event: EventData): void {
  if (!isAndroid) {
    return;
  }

  const control = event.object as NativeScriptSwitch;
  const view = control.android as android.widget.Switch;
  androidView = view;
  currentTrackColor = props.checked ? new Color(props.color).argb : OFF_TRACK;
  const context = view.getContext();
  const resources = context.getResources();
  const packageName = context.getPackageName();
  const trackId = resources.getIdentifier('square_switch_track', 'drawable', packageName);
  const thumbId = resources.getIdentifier('square_switch_thumb', 'drawable', packageName);

  view.setShowText(false);
  view.setSplitTrack(false);
  view.setSwitchMinWidth(Utils.layout.toDevicePixels(52));
  view.setSwitchPadding(0);
  view.setThumbTextPadding(0);
  view.setPadding(0, 0, 0, 0);
  view.setBackgroundColor(android.graphics.Color.TRANSPARENT);
  view.setTrackDrawable(androidx.core.content.ContextCompat.getDrawable(context, trackId));
  view.setThumbDrawable(androidx.core.content.ContextCompat.getDrawable(context, thumbId));
  view.requestLayout();
}

function onNativeChange(event: { value: boolean }): void {
  animateTrack(event.value);
  emit('checkedChange', event);
}

function animateTrack(checked: boolean): void {
  const view = androidView;
  if (!isAndroid || !view || !view.isEnabled()) {
    return;
  }

  trackAnimator?.cancel();
  const target = checked ? new Color(props.color).argb : OFF_TRACK;
  const colors = Array.create(java.lang.Object, 2);
  colors[0] = java.lang.Integer.valueOf(currentTrackColor);
  colors[1] = java.lang.Integer.valueOf(target);

  const animator = android.animation.ValueAnimator.ofObject(
    new android.animation.ArgbEvaluator(),
    colors,
  );
  animator.setDuration(140);
  animator.addUpdateListener(new android.animation.ValueAnimator.AnimatorUpdateListener({
    onAnimationUpdate(valueAnimator) {
      currentTrackColor = valueAnimator.getAnimatedValue().intValue();
      view.getTrackDrawable().setColorFilter(
        currentTrackColor,
        android.graphics.PorterDuff.Mode.SRC_IN,
      );
      view.invalidate();
    },
  }));
  trackAnimator = animator;
  animator.start();
}

// A tint left by the colour animation would mask the selector's disabled colour.
watch(
  () => props.isEnabled,
  () => {
    const view = androidView;
    if (!isAndroid || !view) {
      return;
    }
    trackAnimator?.cancel();
    view.getTrackDrawable().clearColorFilter();
    currentTrackColor = props.checked ? new Color(props.color).argb : OFF_TRACK;
    view.refreshDrawableState();
    view.invalidate();
  },
);
</script>
