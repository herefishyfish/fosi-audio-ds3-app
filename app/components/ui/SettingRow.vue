<template>
  <StackLayout class="mb-4">
    <!-- Header: label on the left, live value on the right. -->
    <GridLayout columns="*, auto" rows="auto">
      <Label col="0" class="text-base" textWrap="true">{{ settingLabel }}</Label>
      <Label
        col="1"
        class="muted text-sm"
        verticalAlignment="center"
        v-if="live.setting.kind !== 'switch'"
      >{{ valueText }}</Label>
    </GridLayout>

    <!-- Slider -->
    <GridLayout
      v-if="live.setting.kind === 'slider'"
      columns="*"
      rows="auto"
      class="mt-1"
    >
      <!--
        Deliberately not disabled while a write is in flight. Volume writes go out
        continuously during a drag and each one is a round trip to the USB worker,
        so binding `isEnabled` to `busy` toggled the slider off and on under the
        finger. Edits are optimistic and coalesced, so nothing is lost by staying
        live, and the store refuses overlapping writes on its own.
      -->
      <Slider
        col="0"
        :value="sliderValue"
        :minValue="slider.min"
        :maxValue="slider.max"
        @valueChange="onSliderChange"
      />
    </GridLayout>

    <!-- Switch -->
    <GridLayout v-else-if="live.setting.kind === 'switch'" columns="*, auto" rows="auto">
      <Label col="0" class="muted text-sm" verticalAlignment="center">{{ valueText }}</Label>
      <SquareSwitch
        col="1"
        :checked="Boolean(live.value)"
        :isEnabled="!live.busy"
        @checkedChange="onSwitchChange"
      />
    </GridLayout>

    <template v-else-if="live.setting.kind === 'choice'">
      <!-- Short choices are faster and clearer as a compact segmented row. -->
      <GridLayout
        v-if="choice.options.length <= 3"
        class="choice-grid mt-1"
        :columns="choiceColumns"
      >
        <Button
          v-for="(option, index) in choice.options"
          :key="option.value"
          :col="choiceColumn(index)"
          class="choice-segment"
          :class="[
            option.value === Number(live.value) ? 'on' : '',
            live.setting.key === 'ds3.uacMode' ? 'uac-mode-button' : '',
          ]"
          :isEnabled="!live.busy"
          @tap="emit('write', live.setting.key, option.value)"
        >{{ settingText(option.label) }}</Button>
      </GridLayout>

      <!-- Long lists still use a native action menu instead of wrapping. -->
      <Button
        v-else
        class="choice-button mt-1"
        :isEnabled="!live.busy"
        @tap="chooseOption"
      >{{ valueText }}</Button>
    </template>

    <!-- Info: multi-line read-only text. -->
    <Label
      v-else
      class="mono muted mt-1"
      textWrap="true"
    >{{ String(live.value) || '-' }}</Label>

    <Label
      v-if="translatedHelp"
      class="muted text-xs mt-1"
      textWrap="true"
    >{{ translatedHelp }}</Label>
    <Label
      v-if="live.error"
      class="log-error text-xs mt-1"
      textWrap="true"
    >{{ live.error }}</Label>
  </StackLayout>
</template>

<script setup lang="ts">
import { action } from '@nativescript/core';
import { localize } from '~/localization';
import { computed } from 'nativescript-vue';

import SquareSwitch from './SquareSwitch.vue';
import type { ChoiceSetting, SliderSetting } from '~/devices';
import type { LiveSetting } from '~/store/usb-store';
import { formatValue } from '~/store/usb-store';

const props = defineProps<{ live: LiveSetting }>();
const emit = defineEmits<{ (event: 'write', key: string, value: number | boolean): void }>();

const slider = computed(() => props.live.setting as SliderSetting);
const choice = computed(() => props.live.setting as ChoiceSetting);
const choiceColumns = computed(() =>
  props.live.setting.key === 'ds3.uacMode'
    ? '*, 10, *'
    : choice.value.options.map(() => '*').join(', '),
);

function choiceColumn(index: number): number {
  return props.live.setting.key === 'ds3.uacMode' ? index * 2 : index;
}

function settingText(text: string): string {
  const key = `settings.${text}`;
  const translated = localize(key);
  return translated === key ? text : translated;
}

const settingLabel = computed(() => settingText(props.live.setting.label));
const valueText = computed(() => settingText(formatValue(props.live.setting, props.live.value)));
const translatedHelp = computed(() => {
  if (!props.live.setting.help) {
    return '';
  }
  const key = `settingHelp.${props.live.setting.key}`;
  const translated = localize(key);
  return translated === key ? props.live.setting.help : translated;
});

/** NativeScript's Slider only speaks numbers; clamp so a stale read cannot throw. */
const sliderValue = computed(() => {
  const value = Number(props.live.value);
  if (!Number.isFinite(value)) {
    return slider.value.min;
  }
  return Math.min(slider.value.max, Math.max(slider.value.min, value));
});

/**
 * Slider drags fire continuously. Coalesce them so one drag becomes one control
 * transfer rather than fifty, which both spares the device and keeps the UI
 * responsive.
 */
let pending: number | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;

function flushPending(setting: SliderSetting): void {
  if (pending === undefined) {
    return;
  }
  emit('write', setting.key, pending);
  pending = undefined;
}

function onSliderChange(event: { value: number }): void {
  const setting = slider.value;
  // Snap to the device's own step so we send a value it will not silently round.
  const stepped = setting.step > 0 ? Math.round(event.value / setting.step) * setting.step : event.value;
  const clamped = Math.min(setting.max, Math.max(setting.min, stepped));

  if (pending === clamped) {
    return;
  }
  pending = clamped;

  if (setting.key === 'ds3.volume') {
    // Volume needs audible feedback during the drag. Send the first value
    // immediately, then the latest value at most every 70 ms so USB traffic
    // remains bounded.
    if (!timer) {
      flushPending(setting);
      timer = setTimeout(() => {
        timer = undefined;
        flushPending(setting);
      }, 70);
    }
    return;
  }

  if (timer) {
    clearTimeout(timer);
  }
  timer = setTimeout(() => {
    timer = undefined;
    flushPending(setting);
  }, 120);
}

function onSwitchChange(event: { value: boolean }): void {
  if (event.value !== Boolean(props.live.value)) {
    emit('write', props.live.setting.key, event.value);
  }
}

async function chooseOption(): Promise<void> {
  const setting = choice.value;
  const labels = setting.options.map((option) => settingText(option.label));
  const selected = await action({
    title: settingText(setting.label),
    message: translatedHelp.value,
    cancelButtonText: localize('common.cancel'),
    actions: labels,
  });
  const index = labels.indexOf(selected);
  const option = setting.options[index];
  if (option && option.value !== Number(props.live.value)) {
    emit('write', setting.key, option.value);
  }
}
</script>
