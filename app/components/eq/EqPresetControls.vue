<template>
  <StackLayout class="panel">
    <Label class="section-title">{{ localize('eq.preset') }}</Label>
    <Button
      class="choice-button"
      :isEnabled="!reloading"
      @tap="emit('choose')"
    >{{ name }}</Button>
    <Button
      v-if="editable"
      class="ghost mt-2"
      :isEnabled="!reloading"
      @tap="emit('reset')"
    >{{ localize('eq.resetBands') }}</Button>
  </StackLayout>
</template>

<script setup lang="ts">
import { localize } from '~/localization';

defineProps<{
  name: string;
  editable: boolean;
  reloading: boolean;
}>();

const emit = defineEmits<{
  (event: 'choose'): void;
  (event: 'reset'): void;
}>();
</script>
