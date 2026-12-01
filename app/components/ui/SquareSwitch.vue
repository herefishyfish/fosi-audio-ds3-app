<template>
  <Switch
    :checked="checked"
    :isEnabled="isEnabled"
    @loaded="onLoaded"
    @unloaded="onUnloaded"
    @checkedChange="onNativeChange"
  />
</template>

<script lang="ts">
import {
  Color,
  Utils,
  isAndroid,
  type EventData,
  type Switch as NativeScriptSwitch,
} from '@nativescript/core';
import { defineComponent, type PropType } from 'nativescript-vue';

import {
  allocateSwitchId,
  deleteSwitchState,
  ensureSwitchState,
  getSwitchState,
} from './native-handles';

export default defineComponent({
  props: {
    checked: { type: Boolean, required: true },
    isEnabled: { type: Boolean, required: true },
    color: { type: String, required: true },
    checkedChangeHandler: {
      type: Function as PropType<(event: { value: boolean }) => void>,
      required: true,
    },
  },
  data() {
    return {
      switchId: allocateSwitchId(),
      offTrack: new Color('#383838').argb,
      trackCleanupTimer: undefined as ReturnType<typeof setTimeout> | undefined,
      currentTrackColor: new Color('#383838').argb,
    };
  },
  watch: {
    isEnabled(): void {
      const view = getSwitchState(this.switchId)?.androidView;
      if (!isAndroid || !view) {
        return;
      }
      this.restoreTrackSelector(view);
    },
  },
  methods: {
    cancelTrackAnimation(): void {
      const state = getSwitchState(this.switchId);
      const animator = state?.trackAnimator;
      if (state) {
        state.trackAnimator = undefined;
      }
      animator?.cancel();
      if (this.trackCleanupTimer) {
        clearTimeout(this.trackCleanupTimer);
        this.trackCleanupTimer = undefined;
      }
    },
    restoreTrackSelector(view: android.widget.Switch): void {
      this.cancelTrackAnimation();
      view.getTrackDrawable().clearColorFilter();
      view.getThumbDrawable().clearColorFilter();
      this.currentTrackColor = view.isChecked() ? new Color(this.color).argb : this.offTrack;
      view.refreshDrawableState();
      view.invalidate();
    },
    onLoaded(event: EventData): void {
      if (!isAndroid) {
        return;
      }

      const control = event.object as NativeScriptSwitch;
      const view = control.android as android.widget.Switch;
      ensureSwitchState(this.switchId).androidView = view;
      this.currentTrackColor = this.checked ? new Color(this.color).argb : this.offTrack;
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
      this.restoreTrackSelector(view);
      view.requestLayout();
    },
    onNativeChange(event: { value: boolean }): void {
      this.animateTrack(event.value);
      this.checkedChangeHandler(event);
    },
    onUnloaded(): void {
      this.cancelTrackAnimation();
      deleteSwitchState(this.switchId);
    },
    animateTrack(checked: boolean): void {
      const state = getSwitchState(this.switchId);
      const view = state?.androidView;
      if (!isAndroid || !state || !view || !view.isEnabled()) {
        return;
      }

      this.cancelTrackAnimation();
      const target = checked ? new Color(this.color).argb : this.offTrack;
      const colors = Array.create(java.lang.Object, 2);
      colors[0] = java.lang.Integer.valueOf(this.currentTrackColor);
      colors[1] = java.lang.Integer.valueOf(target);

      const animator = android.animation.ValueAnimator.ofObject(
        new android.animation.ArgbEvaluator(),
        colors,
      );
      animator.setDuration(140);
      animator.addUpdateListener(new android.animation.ValueAnimator.AnimatorUpdateListener({
        onAnimationUpdate: (valueAnimator) => {
          if (state.trackAnimator !== valueAnimator || !view.isEnabled()) {
            return;
          }
          this.currentTrackColor = valueAnimator.getAnimatedValue().intValue();
          view.getTrackDrawable().setColorFilter(
            this.currentTrackColor,
            android.graphics.PorterDuff.Mode.SRC_IN,
          );
          view.invalidate();
        },
      }));
      state.trackAnimator = animator;
      animator.start();

      this.trackCleanupTimer = setTimeout(() => {
        this.trackCleanupTimer = undefined;
        if (state.trackAnimator === animator) {
          state.trackAnimator = undefined;
          view.getTrackDrawable().clearColorFilter();
          view.getThumbDrawable().clearColorFilter();
          this.currentTrackColor = view.isChecked() ? new Color(this.color).argb : this.offTrack;
          view.refreshDrawableState();
          view.invalidate();
        }
      }, 160);
    },
  },
});
</script>
