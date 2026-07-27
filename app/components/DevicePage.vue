<template>
  <Page androidOverflowEdge="none" @navigatingFrom="onLeaving">
    <ActionBar :title="title">
      <NavigationButton @tap="goBack">{{ localize('common.back') }}</NavigationButton>
      <ActionItem android.position="actionBar">
        <!--
          The DS3 ignores the EQ entirely in UAC 1.0. Greyed rather than removed:
          the control vanishing on a mode switch reads as a bug, whereas a dead
          one alongside the disabled EQ tab reads as "not here, but it exists".
          The label needs muting explicitly - only the Switch greys itself.
        -->
        <GridLayout columns="auto, auto" class="actionbar-eq">
          <Label
            col="0"
            verticalAlignment="center"
            :class="eqAvailable && store.eqEnabled.value ? '' : 'muted'"
          >{{ localize('device.eq') }}</Label>
          <SquareSwitch
            col="1"
            :checked="store.eqEnabled.value"
            :isEnabled="eqAvailable"
            :color="eqSwitchColor"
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
        textAlignment="center"
        padding="6"
      >{{ localize('device.demoBanner') }}</Label>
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
          :class="[active === tab ? 'tab-active' : '', tab === 'EQ' && !eqAvailable ? 'tab-disabled' : '']"
          :isEnabled="tab !== 'EQ' || eqAvailable"
          @tap="active = tab"
        >{{ tabLabel(tab) }}</Button>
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
import type {
  AndroidActivityBackPressedEventData,
  ApplicationEventData,
} from '@nativescript/core/application/application-interfaces';
import { localize } from '~/localization';
import { computed, onMounted, onUnmounted, ref, watch, $navigateBack } from 'nativescript-vue';

import ConsolePanel from './panels/ConsolePanel.vue';
import ControlsPanel from './panels/ControlsPanel.vue';
import EqPanel from './panels/EqPanel.vue';
import TopologyPanel from './panels/TopologyPanel.vue';
import SquareSwitch from './ui/SquareSwitch.vue';
import { debugMode } from '~/config';
import {
  disconnect,
  refreshSetting,
  store,
  writeEqEnabled,
} from '~/store/usb-store';

type Tab = 'Control' | 'EQ' | 'USB' | 'Console';

// Computed, not a constant: the debug UI can be unlocked from Home while this page
// is already open, and the USB and Console tabs should appear when it is.
const tabs = computed<readonly Tab[]>(() =>
  debugMode.value ? ['Control', 'EQ', 'USB', 'Console'] : ['Control', 'EQ'],
);
const active = ref<Tab>('Control');

function tabLabel(tab: Tab): string {
  const keys: Record<Tab, string> = {
    Control: 'device.control',
    EQ: 'device.eq',
    USB: 'device.usb',
    Console: 'device.console',
  };
  return localize(keys[tab]);
}

/**
 * The EQ needs the vendor protocol and UAC 2.0.
 *
 * The UAC half is an observed hardware limit, not something the protocol reports:
 * in UAC 1.0 the DS3 accepts every EQ command and changes nothing audible. Fosi's
 * own control centre renders its EQ with no mode condition and has the same dead
 * controls there, so the bundle is no guide - this was confirmed on hardware in
 * both apps. Disabling the tab is better than offering an EQ that does nothing.
 */
const eqAvailable = computed(() => store.ds3Ready.value && !store.inUac1.value);

/**
 * Tint for the ActionBar EQ switch.
 *
 * Set as a property rather than left to CSS: the global `Switch { color: #FF4D00 }`
 * rule applies whatever the enabled state, so a disabled switch kept the accent and
 * still read as live. Same two tokens the EQ curve uses.
 */
const eqSwitchColor = computed(() => (eqAvailable.value ? '#FF4D00' : '#808080'));

// Leaving the user stranded on a tab that just got disabled would be worse than
// moving them, so fall back to Control if the DAC switches to UAC 2.0.
watch(eqAvailable, (available) => {
  if (!available && active.value === 'EQ') {
    active.value = 'Control';
  }
});
const tabColumns = computed(() => tabs.value.map(() => '*').join(', '));

const title = computed(() => store.connectedDevice.value?.productName ?? localize('common.device'));
const panelKey = computed(() => store.connectedDevice.value?.key ?? 'disconnected');
const demoMode = store.demoMode;
let volumePoll: ReturnType<typeof setTimeout> | undefined;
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
  // `checkedChange` fires for programmatic assignment as well as taps, so a write
  // must never be inferred from the event alone - check it against the value the
  // device last reported, and refuse outright where the DAC would ignore it.
  if (eqAvailable.value && event.value !== store.eqEnabled.value) {
    void writeEqEnabled(event.value);
  }
}

function returnToFirstTab(): boolean {
  if (!store.connectedDevice.value || active.value !== 'EQ') {
    return false;
  }
  active.value = tabs.value[0] ?? 'Control';
  return true;
}

function minimizeConnectedApp(): boolean {
  if (!isAndroid || !store.connectedDevice.value || active.value !== 'Control') {
    return false;
  }
  const activity =
    Application.android.foregroundActivity ?? Application.android.startActivity;
  return activity?.moveTaskToBack(true) ?? false;
}

function onAndroidBackPressed(args: ApplicationEventData): void {
  const event = args as AndroidActivityBackPressedEventData;
  if (returnToFirstTab() || minimizeConnectedApp()) {
    event.cancel = true;
  }
}

/**
 * The DS3 knob changes volume outside the app, so sample just that cheap scalar
 * setting while this screen is visible.
 *
 * Self-scheduling rather than `setInterval`: the read is a round trip to the USB
 * worker now, and a fixed interval would keep queueing reads behind one that is
 * taking its time until the backlog outlived the screen.
 */
function scheduleVolumePoll(): void {
  volumePoll = setTimeout(() => {
    void refreshSetting('ds3.volume').finally(() => {
      if (volumePoll !== undefined) {
        scheduleVolumePoll();
      }
    });
  }, 750);
}

onMounted(() => {
  if (isAndroid) {
    Application.android.on(Application.android.activityBackPressedEvent, onAndroidBackPressed);
  }
  scheduleVolumePoll();
});

onUnmounted(() => {
  if (isAndroid) {
    Application.android.off(Application.android.activityBackPressedEvent, onAndroidBackPressed);
  }
  cancelDisconnectNavigation();
  if (volumePoll) {
    clearTimeout(volumePoll);
  }
  // Also the signal to the in-flight poll that it must not schedule another.
  volumePoll = undefined;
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
  if (returnToFirstTab() || minimizeConnectedApp()) {
    return;
  }
  $navigateBack();
}
</script>
