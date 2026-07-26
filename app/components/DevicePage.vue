<template>
  <Page androidOverflowEdge="none" @navigatingFrom="onLeaving">
    <ActionBar :title="title">
      <NavigationButton text="Back" @tap="goBack" />
      <ActionItem android.position="actionBar">
        <GridLayout columns="auto, auto" class="actionbar-eq">
          <Label col="0" text="EQ" verticalAlignment="center" />
          <Switch
            col="1"
            width="44"
            :checked="store.eqEnabled.value"
            @checkedChange="onEqSwitch"
          />
        </GridLayout>
      </ActionItem>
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
      <GridLayout row="1" :columns="tabColumns" class="tab-bar">
        <Button
          v-for="(tab, index) in tabs"
          :key="tab"
          :col="index"
          class="tab"
          :class="active === tab ? 'tab-active' : ''"
          :text="tab"
          @tap="active = tab"
        />
      </GridLayout>

      <ControlsPanel v-if="active === 'Control'" :key="panelKey" row="2" />
      <EqPanel v-else-if="active === 'EQ'" :key="panelKey" row="2" />
      <TopologyPanel v-else-if="active === 'USB'" :key="panelKey" row="2" />
      <ConsolePanel v-else :key="panelKey" row="2" />
    </GridLayout>
  </Page>
</template>

<script setup lang="ts">
import { Application, isAndroid } from '@nativescript/core';
import type { AndroidActivityBackPressedEventData } from '@nativescript/core';
import { computed, onMounted, onUnmounted, ref, watch, $navigateBack } from 'nativescript-vue';

import ConsolePanel from './panels/ConsolePanel.vue';
import ControlsPanel from './panels/ControlsPanel.vue';
import EqPanel from './panels/EqPanel.vue';
import TopologyPanel from './panels/TopologyPanel.vue';
import { NO_DEBUG_MODE } from '~/config';
import {
  disconnect,
  refreshSetting,
  store,
  writeEqEnabled,
} from '~/store/usb-store';

type Tab = 'Control' | 'EQ' | 'USB' | 'Console';
const tabs: readonly Tab[] = NO_DEBUG_MODE
  ? ['Control', 'EQ']
  : ['Control', 'EQ', 'USB', 'Console'];
const active = ref<Tab>('Control');
const tabColumns = computed(() => tabs.map(() => '*').join(', '));

const title = computed(() => store.connectedDevice.value?.productName ?? 'Device');
const panelKey = computed(() => store.connectedDevice.value?.key ?? 'disconnected');
const demoMode = store.demoMode;
let volumePoll: ReturnType<typeof setInterval> | undefined;
let disconnectNavigation: ReturnType<typeof setTimeout> | undefined;
let leaving = false;
let preserveReconnectOnLeave = false;

function cancelDisconnectNavigation(): void {
  if (disconnectNavigation) {
    clearTimeout(disconnectNavigation);
    disconnectNavigation = undefined;
  }
}

watch(
  () => store.connectedDevice.value?.key,
  (deviceKey) => {
    cancelDisconnectNavigation();
    if (!deviceKey && !leaving) {
      disconnectNavigation = setTimeout(() => {
        disconnectNavigation = undefined;
        if (!store.connectedDevice.value && !leaving) {
          preserveReconnectOnLeave = true;
          $navigateBack();
        }
      }, 3000);
    }
  },
);

function onEqSwitch(event: { value: boolean }): void {
  if (event.value !== store.eqEnabled.value) {
    writeEqEnabled(event.value);
  }
}

function returnToFirstTab(): boolean {
  if (!store.connectedDevice.value || active.value !== 'EQ') {
    return false;
  }
  active.value = tabs[0] ?? 'Control';
  return true;
}

function onAndroidBackPressed(event: AndroidActivityBackPressedEventData): void {
  if (returnToFirstTab()) {
    event.cancel = true;
  }
}

onMounted(() => {
  if (isAndroid) {
    Application.android.on(Application.android.activityBackPressedEvent, onAndroidBackPressed);
  }
  // The DS3 knob changes volume outside the app, so sample just that cheap
  // scalar setting while this screen is visible.
  volumePoll = setInterval(() => refreshSetting('ds3.volume'), 750);
});

onUnmounted(() => {
  if (isAndroid) {
    Application.android.off(Application.android.activityBackPressedEvent, onAndroidBackPressed);
  }
  cancelDisconnectNavigation();
  if (volumePoll) {
    clearInterval(volumePoll);
    volumePoll = undefined;
  }
});

/**
 * Closing the session on leave is deliberate: holding an Android USB file
 * descriptor open in the background is how you end up unable to reopen the
 * device until it is replugged.
 */
function onLeaving(): void {
  leaving = true;
  cancelDisconnectNavigation();
  disconnect(!preserveReconnectOnLeave);
}

function goBack(): void {
  if (returnToFirstTab()) {
    return;
  }
  $navigateBack();
}
</script>
