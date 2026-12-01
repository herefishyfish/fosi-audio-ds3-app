<template>
  <Page
    androidOverflowEdge="none"
    @loaded="onPageLoaded"
    @unloaded="onPageUnloaded"
    @navigatingFrom="onLeaving"
  >
    <ActionBar :title="title">
      <NavigationButton :text="localize('common.back')" @tap="goBack" />
      <ActionItem android.position="actionBar">
        <GridLayout columns="auto, auto" class="actionbar-eq">
          <Label
            col="0"
            verticalAlignment="center"
            :class="eqAvailable && eqEnabled ? '' : 'muted'"
            :text="localize('device.eq')"
          />
          <SquareSwitch
            col="1"
            :checked="eqEnabled"
            :isEnabled="eqAvailable"
            :color="eqSwitchColor"
            :checkedChangeHandler="onEqSwitch"
          />
        </GridLayout>
      </ActionItem>
    </ActionBar>

    <GridLayout rows="auto, auto, *">
      <Label
        v-if="demoMode"
        row="0"
        class="chip chip-on"
        textAlignment="center"
        padding="6"
        :text="localize('device.demoBanner')"
      />
      <GridLayout row="1" :columns="tabColumns" class="tab-bar">
        <Button
          v-for="(tab, index) in tabs"
          :key="tab"
          :col="index"
          :class="tabClass(tab)"
          :isEnabled="tab !== 'EQ' || eqAvailable"
          :text="tabLabel(tab)"
          @tap="selectTab(tab)"
        />
      </GridLayout>

      <ControlsPanel v-if="active === 'Control'" :key="panelKey" row="2" />
      <EqPanel v-else-if="active === 'EQ'" :key="panelKey" row="2" />
      <TopologyPanel v-else-if="active === 'USB'" :key="panelKey" row="2" />
      <ConsolePanel v-else :key="panelKey" row="2" />
    </GridLayout>
  </Page>
</template>

<script lang="ts">
import { Application, Frame, isAndroid } from '@nativescript/core';
import type {
  AndroidActivityBackPressedEventData,
  ApplicationEventData,
} from '@nativescript/core/application/application-interfaces';
import { defineComponent } from 'nativescript-vue';

import ConsolePanel from './panels/ConsolePanel.vue';
import ControlsPanel from './panels/ControlsPanel.vue';
import EqPanel from './panels/EqPanel.vue';
import TopologyPanel from './panels/TopologyPanel.vue';
import SquareSwitch from './ui/SquareSwitch.vue';
import { debugMode } from '~/config';
import { localize } from '~/localization';
import {
  disconnect,
  store,
  writeEqEnabled,
} from '~/store/usb-store';

export default defineComponent({
  components: {
    ConsolePanel,
    ControlsPanel,
    EqPanel,
    TopologyPanel,
    SquareSwitch,
  },
  data() {
    return {
      active: 'Control',
      disconnectNavigation: undefined as ReturnType<typeof setTimeout> | undefined,
      leaving: false,
      preserveReconnectOnLeave: false,
      backHandler: undefined as ((args: ApplicationEventData) => void) | undefined,
    };
  },
  computed: {
    tabs(): string[] {
      return debugMode.value ? ['Control', 'EQ', 'USB', 'Console'] : ['Control', 'EQ'];
    },
    eqAvailable(): boolean {
      return store.ds3Ready.value && !store.inUac1.value;
    },
    eqEnabled(): boolean {
      return store.eqEnabled.value;
    },
    eqSwitchColor(): string {
      return this.eqAvailable ? '#FF4D00' : '#808080';
    },
    tabColumns(): string {
      return this.tabs.map(() => '*').join(', ');
    },
    title(): string {
      return store.connectedDevice.value?.productName ?? localize('common.device');
    },
    panelKey(): string {
      return store.connectedDevice.value?.key ?? 'disconnected';
    },
    connectedKey(): string | undefined {
      return store.connectedDevice.value?.key;
    },
    reconnecting(): boolean {
      return store.reconnecting.value || store.connecting.value;
    },
    demoMode(): boolean {
      return store.demoMode.value;
    },
  },
  watch: {
    eqAvailable(available: boolean): void {
      if (!available && this.active === 'EQ') {
        this.active = 'Control';
      }
    },
    connectedKey(): void {
      this.scheduleDisconnectNavigation();
    },
    reconnecting(): void {
      this.scheduleDisconnectNavigation();
    },
  },
  methods: {
    localize(key: string): string {
      return localize(key);
    },
    selectTab(tab: string): void {
      this.active = tab;
    },
    tabClass(tab: string): string {
      const parts = ['tab'];
      if (this.active === tab) {
        parts.push('tab-active');
      }
      if (tab === 'EQ' && !this.eqAvailable) {
        parts.push('tab-disabled');
      }
      return parts.join(' ');
    },
    tabLabel(tab: string): string {
      if (tab === 'Control') return localize('device.control');
      if (tab === 'EQ') return localize('device.eq');
      if (tab === 'USB') return localize('device.usb');
      return localize('device.console');
    },
    cancelDisconnectNavigation(): void {
      if (this.disconnectNavigation) {
        clearTimeout(this.disconnectNavigation);
        this.disconnectNavigation = undefined;
      }
    },
    scheduleDisconnectNavigation(): void {
      this.cancelDisconnectNavigation();
      if (this.connectedKey || this.leaving) {
        return;
      }
      // UAC 2.0 -> UAC 1.0 re-enumeration can take ~3.5-4s (plus USB permission
      // approval), so hold the screen open while a reconnect or open is active.
      const delayMs = this.reconnecting ? 10000 : 3000;
      this.disconnectNavigation = setTimeout(() => {
        this.disconnectNavigation = undefined;
        if (
          !store.connectedDevice.value &&
          !store.reconnecting.value &&
          !store.connecting.value &&
          !this.leaving
        ) {
          this.preserveReconnectOnLeave = true;
          Frame.topmost()?.goBack();
        }
      }, delayMs);
    },
    onEqSwitch(event: { value: boolean }): void {
      if (this.eqAvailable && event.value !== store.eqEnabled.value) {
        void writeEqEnabled(event.value);
      }
    },
    returnToFirstTab(): boolean {
      if (!store.connectedDevice.value || this.active !== 'EQ') {
        return false;
      }
      this.active = this.tabs[0] ?? 'Control';
      return true;
    },
    minimizeConnectedApp(): boolean {
      if (!isAndroid || !store.connectedDevice.value || this.active !== 'Control') {
        return false;
      }
      const activity =
        Application.android.foregroundActivity ?? Application.android.startActivity;
      return activity?.moveTaskToBack(true) ?? false;
    },
    onAndroidBackPressed(args: ApplicationEventData): void {
      const event = args as AndroidActivityBackPressedEventData;
      if (this.returnToFirstTab() || this.minimizeConnectedApp()) {
        event.cancel = true;
      }
    },
    onPageLoaded(): void {
      if (isAndroid && !this.backHandler) {
        this.backHandler = (args: ApplicationEventData) => this.onAndroidBackPressed(args);
        Application.android.on(Application.android.activityBackPressedEvent, this.backHandler);
      }
    },
    onPageUnloaded(): void {
      if (isAndroid && this.backHandler) {
        Application.android.off(Application.android.activityBackPressedEvent, this.backHandler);
        this.backHandler = undefined;
      }
      this.cancelDisconnectNavigation();
    },
    onLeaving(): void {
      this.leaving = true;
      this.cancelDisconnectNavigation();
      disconnect(!this.preserveReconnectOnLeave);
    },
    goBack(): void {
      if (this.returnToFirstTab() || this.minimizeConnectedApp()) {
        return;
      }
      Frame.topmost()?.goBack();
    },
  },
});
</script>
