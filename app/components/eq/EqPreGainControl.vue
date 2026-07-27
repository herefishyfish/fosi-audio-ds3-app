<template>
  <StackLayout class="panel">
    <GridLayout columns="auto, *, auto" rows="auto">
      <Label col="0" class="section-title" verticalAlignment="center">
        {{ localize('eq.preGain') }}
      </Label>
      <Slider
        col="1"
        class="mx-3"
        :value="sliderValue"
        :minValue="minimum"
        maxValue="0"
        :isEnabled="editable && !reloading"
        @valueChange="emit('change', $event.value)"
      />
      <Label col="2" class="mono" verticalAlignment="center">{{ `${value} dB` }}</Label>
    </GridLayout>
  </StackLayout>
</template>

<script setup lang="ts">
import { computed } from 'nativescript-vue';

import { localize } from '~/localization';

const props = defineProps<{
  value: number;
  minimum: number;
  editable: boolean;
  reloading: boolean;
}>();

const emit = defineEmits<{
  (event: 'change', value: number): void;
}>();

const sliderValue = computed(() =>
  Math.max(props.minimum, Math.min(0, props.value)),
);
</script>
