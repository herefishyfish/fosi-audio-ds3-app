<template>
  <StackLayout class="mb-4">
    <!-- Header: label on the left, live value on the right. -->
    <GridLayout columns="*, auto" rows="auto">
      <Label col="0" class="text-base" textWrap="true" :text="settingLabel" />
      <Label
        v-if="live.setting.kind !== 'switch'"
        col="1"
        class="muted text-sm"
        verticalAlignment="center"
        :text="valueText"
      />
    </GridLayout>

    <!-- Slider -->
    <GridLayout
      v-if="live.setting.kind === 'slider'"
      columns="*"
      rows="auto"
      class="mt-1"
    >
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
      <Label col="0" class="muted text-sm" verticalAlignment="center" :text="valueText" />
      <SquareSwitch
        col="1"
        :checked="Boolean(live.value)"
        :isEnabled="!live.busy"
        color="#FF4D00"
        :checkedChangeHandler="onSwitchChange"
      />
    </GridLayout>

    <StackLayout v-else-if="live.setting.kind === 'choice'">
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
          :class="choiceSegmentClass(option.value)"
          :isEnabled="!live.busy"
          :text="settingText(option.label)"
          @tap="emitWrite(live.setting.key, option.value)"
        />
      </GridLayout>

      <!-- Long lists still use a native action menu instead of wrapping. -->
      <Button
        v-else
        class="choice-button mt-1"
        :isEnabled="!live.busy"
        :text="valueText"
        @tap="chooseOption"
      />
    </StackLayout>

    <!-- Info: multi-line read-only text. -->
    <Label
      v-else
      class="mono muted mt-1"
      textWrap="true"
      :text="String(live.value) || '-'"
    />

    <Label
      v-if="translatedHelp"
      class="muted text-xs mt-1"
      textWrap="true"
      :text="translatedHelp"
    />
    <Label
      v-if="live.error"
      class="log-error text-xs mt-1"
      textWrap="true"
      :text="live.error"
    />
  </StackLayout>
</template>

<script lang="ts">
import { action } from '@nativescript/core';
import { defineComponent, type PropType } from 'nativescript-vue';

import SquareSwitch from './SquareSwitch.vue';
import type { ChoiceSetting, SliderSetting } from '~/devices';
import { localize } from '~/localization';
import type { LiveSetting, SettingWritePayload } from '~/store/usb-store';
import { formatValue } from '~/store/usb-store';

export default defineComponent({
  components: { SquareSwitch },
  props: {
    live: { type: Object as PropType<LiveSetting>, required: true },
    writeHandler: {
      type: Function as PropType<(payload: SettingWritePayload) => void>,
      required: true,
    },
  },
  data() {
    return {
      pending: undefined as number | undefined,
      timer: undefined as ReturnType<typeof setTimeout> | undefined,
    };
  },
  computed: {
    slider(): SliderSetting {
      return this.live.setting as SliderSetting;
    },
    choice(): ChoiceSetting {
      return this.live.setting as ChoiceSetting;
    },
    choiceColumns(): string {
      return this.live.setting.key === 'ds3.uacMode'
        ? '*, 10, *'
        : this.choice.options.map(() => '*').join(', ');
    },
    settingLabel(): string {
      return this.settingText(this.live.setting.label);
    },
    valueText(): string {
      return this.settingText(formatValue(this.live.setting, this.live.value));
    },
    translatedHelp(): string {
      if (!this.live.setting.help) {
        return '';
      }
      const key = `settingHelp.${this.live.setting.key}`;
      const translated = localize(key);
      return translated === key ? this.live.setting.help : translated;
    },
    sliderValue(): number {
      const value = Number(this.live.value);
      if (!Number.isFinite(value)) {
        return this.slider.min;
      }
      return Math.min(this.slider.max, Math.max(this.slider.min, value));
    },
  },
  methods: {
    choiceColumn(index: number): number {
      return this.live.setting.key === 'ds3.uacMode' ? index * 2 : index;
    },
    choiceSegmentClass(optionValue: number): string {
      const parts = ['choice-segment'];
      if (optionValue === Number(this.live.value)) {
        parts.push('on');
      }
      if (this.live.setting.key === 'ds3.uacMode') {
        parts.push('uac-mode-button');
      }
      return parts.join(' ');
    },
    settingText(text: string): string {
      const key = `settings.${text}`;
      const translated = localize(key);
      return translated === key ? text : translated;
    },
    emitWrite(key: string, value: number | boolean): void {
      this.writeHandler({ key, value });
    },
    flushPending(setting: SliderSetting): void {
      if (this.pending === undefined) {
        return;
      }
      this.writeHandler({ key: setting.key, value: this.pending });
      this.pending = undefined;
    },
    onSliderChange(event: { value: number }): void {
      const setting = this.slider;
      const stepped = setting.step > 0 ? Math.round(event.value / setting.step) * setting.step : event.value;
      const clamped = Math.min(setting.max, Math.max(setting.min, stepped));

      if (this.pending === clamped) {
        return;
      }
      this.pending = clamped;

      if (setting.key === 'ds3.volume') {
        if (!this.timer) {
          this.flushPending(setting);
          this.timer = setTimeout(() => {
            this.timer = undefined;
            this.flushPending(setting);
          }, 70);
        }
        return;
      }

      if (this.timer) {
        clearTimeout(this.timer);
      }
      this.timer = setTimeout(() => {
        this.timer = undefined;
        this.flushPending(setting);
      }, 120);
    },
    onSwitchChange(event: { value: boolean }): void {
      if (event.value !== Boolean(this.live.value)) {
        this.writeHandler({ key: this.live.setting.key, value: event.value });
      }
    },
    async chooseOption(): Promise<void> {
      const setting = this.choice;
      const labels = setting.options.map((option) => this.settingText(option.label));
      const selected = await action({
        title: this.settingText(setting.label),
        message: this.translatedHelp,
        cancelButtonText: localize('common.cancel'),
        actions: labels,
      });
      const index = labels.indexOf(selected);
      const option = setting.options[index];
      if (option && option.value !== Number(this.live.value)) {
        this.writeHandler({ key: setting.key, value: option.value });
      }
    },
  },
});
</script>
