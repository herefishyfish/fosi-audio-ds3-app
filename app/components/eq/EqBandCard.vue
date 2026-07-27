<template>
  <StackLayout class="panel band-panel">
    <GridLayout
      class="band-header"
      columns="auto, *, auto"
      rows="auto"
      @tap="toggle"
    >
      <Label col="0" class="mono accent" verticalAlignment="center">{{ band.bandIndex + 1 }}</Label>
      <Label col="1" class="ml-2" verticalAlignment="center">{{ filterTypeLabel }}</Label>
      <Label col="2" class="mono" verticalAlignment="center">
        {{ `${Math.round(band.centerFreq)} Hz  ${expanded ? '-' : '+'}` }}
      </Label>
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
        @tap="emit('chooseFilterType')"
      >{{ filterTypeLabel }}</Button>

      <GridLayout columns="auto, *, auto" rows="auto" class="mt-2">
        <Label col="0" class="mono muted" verticalAlignment="center">GAIN</Label>
        <Slider
          col="1"
          class="mx-2"
          :value="clampedGain"
          minValue="-30"
          maxValue="30"
          :isEnabled="editable && !reloading"
          @valueChange="emit('gain', $event.value)"
        />
        <Label col="2" class="mono" verticalAlignment="center">
          {{ `${band.gain > 0 ? '+' : ''}${band.gain.toFixed(1)} dB` }}
        </Label>
      </GridLayout>

      <GridLayout columns="auto, *, auto, *" rows="auto" class="mt-1">
        <Label col="0" class="mono muted" verticalAlignment="center">FRQ</Label>
        <TextField
          col="1"
          class="mx-2"
          keyboardType="number"
          :text="String(Math.round(band.centerFreq))"
          :isEnabled="editable && !reloading"
          @textChange="emit('frequency', $event.value)"
        />
        <Label col="2" class="mono muted" verticalAlignment="center">Q</Label>
        <TextField
          col="3"
          class="ml-2"
          keyboardType="number"
          :text="String(band.q ?? 0.71)"
          :isEnabled="editable && !reloading"
          @textChange="emit('q', $event.value)"
        />
      </GridLayout>
    </StackLayout>
  </StackLayout>
</template>

<script setup lang="ts">
import { computed } from 'nativescript-vue';

import { useAnimatedDisclosure } from '~/composables/useAnimatedDisclosure';
import type { Ds3EqBand } from '~/devices/ds3-protocol';

type Band = Ds3EqBand & { q?: number };

const props = withDefaults(defineProps<{
  band: Band;
  index: number;
  filterTypeLabel: string;
  editable: boolean;
  reloading: boolean;
  initiallyExpanded?: boolean;
}>(), {
  initiallyExpanded: false,
});

const emit = defineEmits<{
  (event: 'chooseFilterType'): void;
  (event: 'gain', value: number): void;
  (event: 'frequency', value: string): void;
  (event: 'q', value: string): void;
}>();

const bodyId = computed(() => `band-controls-${props.index}`);
const clampedGain = computed(() => Math.max(-30, Math.min(30, props.band.gain)));
const {
  expanded,
  mounted,
  onBodyLoaded,
  onBodyUnloaded,
  toggle,
} = useAnimatedDisclosure({
  bodyId: () => bodyId.value,
  initiallyExpanded: props.initiallyExpanded,
});
</script>
