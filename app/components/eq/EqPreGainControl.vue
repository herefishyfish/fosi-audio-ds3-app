<template>
  <StackLayout class="panel">
    <GridLayout columns="auto, *, auto" rows="auto">
      <Label col="0" class="section-title" verticalAlignment="center" :text="preGainLabel" />
      <Slider
        col="1"
        class="mx-3"
        :value="sliderValue"
        :minValue="minimum"
        maxValue="0"
        :isEnabled="editable && !reloading"
        @valueChange="onSliderChange"
      />
      <Label col="2" class="mono" verticalAlignment="center" :text="valueLabel" />
    </GridLayout>
  </StackLayout>
</template>

<script lang="ts">
import { defineComponent, type PropType } from 'nativescript-vue';

import { localize } from '~/localization';

export default defineComponent({
  props: {
    value: { type: Number, required: true },
    minimum: { type: Number, required: true },
    editable: { type: Boolean, required: true },
    reloading: { type: Boolean, required: true },
    changeHandler: {
      type: Function as PropType<(value: number) => void>,
      required: true,
    },
  },
  computed: {
    preGainLabel(): string {
      return localize('eq.preGain');
    },
    valueLabel(): string {
      return `${this.value} dB`;
    },
    sliderValue(): number {
      return Math.max(this.minimum, Math.min(0, this.value));
    },
  },
  methods: {
    onSliderChange(event: { value: number }): void {
      this.changeHandler(event.value);
    },
  },
});
</script>
