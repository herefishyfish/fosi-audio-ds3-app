<template>
  <StackLayout class="panel">
    <Label class="section-title" :text="presetLabel" />
    <Button
      class="choice-button"
      :isEnabled="!reloading"
      :text="name"
      @tap="onChoose"
    />
    <Button
      v-if="editable"
      class="ghost mt-2"
      :isEnabled="!reloading"
      :text="resetLabel"
      @tap="onReset"
    />
  </StackLayout>
</template>

<script lang="ts">
import { defineComponent, type PropType } from 'nativescript-vue';

import { localize } from '~/localization';

export default defineComponent({
  props: {
    name: { type: String, required: true },
    editable: { type: Boolean, required: true },
    reloading: { type: Boolean, required: true },
    chooseHandler: {
      type: Function as PropType<() => void>,
      required: true,
    },
    resetHandler: {
      type: Function as PropType<() => void>,
      required: true,
    },
  },
  computed: {
    presetLabel(): string {
      return localize('eq.preset');
    },
    resetLabel(): string {
      return localize('eq.resetBands');
    },
  },
  methods: {
    onChoose(): void {
      this.chooseHandler();
    },
    onReset(): void {
      this.resetHandler();
    },
  },
});
</script>
