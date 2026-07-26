<template>
  <Page @navigatingFrom="onLeaving">
    <ActionBar :title="title">
      <NavigationButton text="Back" @tap="goBack" />
    </ActionBar>

    <GridLayout rows="auto, auto, *">
      <!-- Demo mode must never be mistakable for a connected device. -->
      <Label
        v-if="demoMode"
        row="0"
        class="chip chip-on"
        text="DEMO MODE - SIMULATED DEVICE, NO USB TRAFFIC"
        textAlignment="center"
        padding="6"
      />
      <!--
        Tabs and the reload action are ordinary Buttons, not ActionBar items:
        Android renders ActionItem as a native MenuItem which ignores NativeScript
        CSS, so it would come out dark-on-dark against this theme.
      -->
      <GridLayout row="1" columns="*, *, *, *, auto" backgroundColor="#1F1F1F">
        <Button
          v-for="(tab, index) in tabs"
          :key="tab"
          :col="index"
          class="tab"
          :class="active === tab ? 'tab-active' : ''"
          :text="tab"
          @tap="active = tab"
        />
        <Button col="4" class="tab" text="Reload" @tap="refreshAllSettings" />
      </GridLayout>

      <ControlsPanel v-if="active === 'Control'" row="2" />
      <EqPanel v-else-if="active === 'EQ'" row="2" />
      <TopologyPanel v-else-if="active === 'USB'" row="2" />
      <ConsolePanel v-else row="2" />
    </GridLayout>
  </Page>
</template>

<script setup lang="ts">
import { computed, ref, $navigateBack } from 'nativescript-vue';

import ConsolePanel from './panels/ConsolePanel.vue';
import ControlsPanel from './panels/ControlsPanel.vue';
import EqPanel from './panels/EqPanel.vue';
import TopologyPanel from './panels/TopologyPanel.vue';
import { disconnect, refreshAllSettings, store } from '~/store/usb-store';

const tabs = ['Control', 'EQ', 'USB', 'Console'] as const;
const active = ref<(typeof tabs)[number]>('Control');

const title = computed(() => store.connectedDevice.value?.productName ?? 'Device');
const demoMode = store.demoMode;

/**
 * Closing the session on leave is deliberate: holding an Android USB file
 * descriptor open in the background is how you end up unable to reopen the
 * device until it is replugged.
 */
function onLeaving(): void {
  disconnect();
}

function goBack(): void {
  $navigateBack();
}
</script>
