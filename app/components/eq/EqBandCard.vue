<template>
  <StackLayout class="panel band-panel">
    <GridLayout
      class="band-header"
      columns="auto, *, auto"
      rows="auto"
      @tap="toggle"
    >
      <Label col="0" class="mono accent" verticalAlignment="center" :text="String(band.bandIndex + 1)" />
      <Label col="1" class="ml-2" verticalAlignment="center" :text="filterTypeLabel" />
      <Label col="2" class="mono" verticalAlignment="center" :text="headerSummary" />
    </GridLayout>

    <!-- Mount on first use, then retain the native controls across collapses. -->
    <StackLayout
      v-if="mounted"
      :id="bodyId"
      class="band-controls"
      clipToBounds="true"
      height="0"
      opacity="0"
      @loaded="onBodyLoaded"
      @unloaded="onBodyUnloaded"
    >
      <Button
        class="choice-button"
        :isEnabled="editable && !reloading"
        :text="filterTypeLabel"
        @tap="onChooseFilterType"
      />

      <GridLayout columns="auto, *, auto" rows="auto" class="mt-2">
        <Label col="0" class="mono muted" verticalAlignment="center" text="GAIN" />
        <Slider
          col="1"
          class="mx-2"
          :value="clampedGain"
          minValue="-30"
          maxValue="30"
          :isEnabled="editable && !reloading"
          @valueChange="onGainChange"
        />
        <Label col="2" class="mono" verticalAlignment="center" :text="gainLabel" />
      </GridLayout>

      <GridLayout columns="auto, *, auto, *" rows="auto" class="mt-1">
        <Label col="0" class="mono muted" verticalAlignment="center" text="FRQ" />
        <TextField
          col="1"
          class="mx-2"
          keyboardType="number"
          :text="String(Math.round(band.centerFreq))"
          :isEnabled="editable && !reloading"
          @textChange="onFrequencyChange"
        />
        <Label col="2" class="mono muted" verticalAlignment="center" text="Q" />
        <TextField
          col="3"
          class="ml-2"
          keyboardType="number"
          :text="String(band.q ?? 0.71)"
          :isEnabled="editable && !reloading"
          @textChange="onQChange"
        />
      </GridLayout>
    </StackLayout>
  </StackLayout>
</template>

<script lang="ts">
import type { EventData } from '@nativescript/core';
import { computed, defineComponent, type PropType } from 'nativescript-vue';

import { useAnimatedDisclosure } from '~/composables/useAnimatedDisclosure';
import type { EqBand } from '~/devices/ds3-protocol';

export default defineComponent({
  props: {
    band: { type: Object as PropType<EqBand>, required: true },
    index: { type: Number, required: true },
    filterTypeLabel: { type: String, required: true },
    editable: { type: Boolean, required: true },
    reloading: { type: Boolean, required: true },
    initiallyExpanded: { type: Boolean, required: true },
    chooseFilterTypeHandler: {
      type: Function as PropType<(index: number) => void>,
      required: true,
    },
    gainHandler: {
      type: Function as PropType<(index: number, value: number) => void>,
      required: true,
    },
    frequencyHandler: {
      type: Function as PropType<(index: number, value: string) => void>,
      required: true,
    },
    qHandler: {
      type: Function as PropType<(index: number, value: string) => void>,
      required: true,
    },
  },
  setup(props) {
    const bodyId = computed(() => `band-controls-${props.index}`);
    const clampedGain = computed(() => Math.max(-30, Math.min(30, props.band.gain)));
    const disclosure = useAnimatedDisclosure({
      bodyId: () => bodyId.value,
      initiallyExpanded: props.initiallyExpanded,
    });
    const expanded = computed(() => disclosure.expanded.value);
    const mounted = computed(() => disclosure.mounted.value);
    const headerSummary = computed(
      () => `${Math.round(props.band.centerFreq)} Hz  ${disclosure.expanded.value ? '-' : '+'}`,
    );
    const gainLabel = computed(
      () => `${props.band.gain > 0 ? '+' : ''}${props.band.gain.toFixed(1)} dB`,
    );

    function onBodyLoaded(event: EventData): void {
      disclosure.onBodyLoaded(event);
    }

    function onBodyUnloaded(event: EventData): void {
      disclosure.onBodyUnloaded(event);
    }

    function toggle(event: EventData): void {
      disclosure.toggle(event);
    }

    function onChooseFilterType(): void {
      props.chooseFilterTypeHandler(props.index);
    }

    function onGainChange(event: { value: number }): void {
      props.gainHandler(props.index, event.value);
    }

    function onFrequencyChange(event: { value: string }): void {
      props.frequencyHandler(props.index, event.value);
    }

    function onQChange(event: { value: string }): void {
      props.qHandler(props.index, event.value);
    }

    return {
      bodyId,
      clampedGain,
      expanded,
      mounted,
      headerSummary,
      gainLabel,
      onBodyLoaded,
      onBodyUnloaded,
      toggle,
      onChooseFilterType,
      onGainChange,
      onFrequencyChange,
      onQChange,
    };
  },
});
</script>
