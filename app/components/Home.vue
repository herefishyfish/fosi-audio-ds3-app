<template>
  <Frame>
    <Page
      androidOverflowEdge="none"
      @navigatedTo="onNavigatedTo"
      @navigatingFrom="onNavigatingFrom"
    >
      <ActionBar :title="localize('app.name')" @tap="onActionBarTap" />

      <GridLayout v-if="!isDebugMode" rows="*, auto, auto, auto, auto, *" class="p-6">
        <Image
          row="1"
          src="~/assets/logo_icon.png"
          height="72"
          stretch="aspectFit"
          class="mb-4"
        />
        <Label
          row="2"
          class="text-lg font-semibold"
          textAlignment="center"
          :text="localize('home.connectTitle')"
        />
        <Label
          row="3"
          class="muted mt-2"
          textAlignment="center"
          textWrap="true"
          :text="connectionStatus"
        />
        <Button
          v-if="backendAvailable && attachedDs3"
          row="4"
          class="mt-4"
          :isEnabled="!connecting && !scanning"
          :text="localize('home.connect')"
          @tap="retryConnection"
        />
      </GridLayout>

      <ScrollView v-else>
        <StackLayout class="p-4">
          <GridLayout columns="*, auto, auto, auto" class="mb-3">
            <Label
              col="0"
              class="muted text-sm"
              verticalAlignment="center"
              :text="scanning ? localize('home.scanning') : localize('home.attached', String(devices.length))"
            />
            <Button
              col="1"
              class="ghost mr-2"
              :text="currentLocaleName"
              @tap="chooseLanguage"
            />
            <Button
              col="2"
              class="ghost mr-2"
              :isEnabled="!connecting"
              :text="localize('home.demo')"
              @tap="openDemo"
            />
            <Button
              col="3"
              :isEnabled="!scanning"
              :text="localize('home.scan')"
              @tap="refreshDevices"
            />
          </GridLayout>

          <StackLayout class="panel">
            <Label class="section-title" :text="localize('home.demoMode')" />
            <Label
              class="text-sm muted"
              textWrap="true"
              :text="localize('home.demoHelp')"
            />
          </StackLayout>

          <!-- Platform / hardware cannot do this at all. -->
          <StackLayout v-if="!backendAvailable" class="panel">
            <Label class="section-title" :text="localize('home.usbUnavailable')" />
            <Label class="text-sm" textWrap="true" :text="unavailableReason" />
          </StackLayout>

          <StackLayout v-else>
            <StackLayout v-if="devices.length === 0" class="panel">
              <Label class="section-title" :text="localize('home.nothingAttached')" />
              <Label
                class="text-sm muted"
                textWrap="true"
                :text="localize('home.nothingAttachedHelp')"
              />
            </StackLayout>

            <StackLayout v-else class="panel">
              <Label class="section-title" :text="localize('home.attachedDevices', String(devices.length))" />
              <StackLayout>
                <StackLayout v-for="(device, index) in devices" :key="device.key">
                  <StackLayout v-if="index > 0" class="divider" />

                  <GridLayout columns="*, auto" rows="auto, auto, auto">
                    <Label
                      col="0"
                      row="0"
                      class="text-base font-semibold"
                      textWrap="true"
                      :text="deviceTitle(device)"
                    />
                    <Label
                      col="1"
                      row="0"
                      verticalAlignment="center"
                      :class="device.hasPermission ? 'chip chip-on' : 'chip chip-warn'"
                      :text="device.hasPermission ? localize('home.granted') : localize('home.noAccess')"
                    />

                    <Label
                      col="0"
                      colSpan="2"
                      row="1"
                      class="mono muted mt-1"
                      textWrap="true"
                      :text="deviceSubtitle(device)"
                    />

                    <WrapLayout col="0" colSpan="2" row="2" class="mt-2">
                      <Button
                        class="on mr-2 mb-1"
                        :isEnabled="!connecting"
                        :text="isAudioDevice(device) ? localize('home.open') : localize('home.openAnyway')"
                        @tap="open(device)"
                      />
                      <Button
                        v-if="!device.hasPermission"
                        class="mr-2 mb-1"
                        :text="localize('home.requestAccess')"
                        @tap="requestPermission(device)"
                      />
                    </WrapLayout>
                  </GridLayout>
                </StackLayout>
              </StackLayout>
            </StackLayout>
          </StackLayout>

          <StackLayout v-if="log.length > 0" class="panel">
            <Label class="section-title" :text="localize('home.activity')" />
            <StackLayout>
              <Label
                v-for="entry in recentLog"
                :key="entry.at + entry.message"
                :class="entry.level === 'error' ? 'mono log-error' : 'mono muted'"
                textWrap="true"
                :text="`${time(entry.at)}  ${entry.message}`"
              />
            </StackLayout>
            <Button class="mt-2" :text="localize('common.clear')" @tap="clearLog" />
          </StackLayout>
        </StackLayout>
      </ScrollView>
    </Page>
  </Frame>
</template>

<script lang="ts">
import { action, alert } from '@nativescript/core';
import { defineComponent } from 'nativescript-vue';

import DevicePage from './DevicePage.vue';
import {
  DEBUG_UNLOCK_TAPS,
  DEBUG_UNLOCK_WINDOW_MS,
  debugMode,
  toggleDebugMode,
} from '~/config';
import { isKnownDs3Device } from '~/devices/fosi-ds3';
import {
  LOCALE_SYSTEM,
  SUPPORTED_LOCALES,
  localeName,
  localePreference,
  localeShortName,
  localize,
  setLocalePreference,
  type LocalePreference,
} from '~/localization';
import {
  clearLog,
  connect,
  connectDemoDevice,
  logInfo,
  refreshDevices,
  requestPermission,
  store,
} from '~/store/usb-store';
import type { UsbDeviceInfo } from '~/usb';
import { usb } from '~/usb';
import { hex } from '~/usb/bytes';
import { CLASS_AUDIO, className } from '~/usb/constants';

export default defineComponent({
  data() {
    return {
      backendAvailable: usb().available,
      unavailableReason: usb().unavailableReason ?? localize('home.usbUnavailableFallback'),
      selectedLocale: localePreference() as LocalePreference,
      autoOpenAttempted: new Set<string>(),
      openingKey: undefined as string | undefined,
      homeVisible: false,
      showingDevicePage: false,
      debugTaps: 0,
      lastDebugTapAt: 0,
    };
  },
  computed: {
    isDebugMode(): boolean {
      return debugMode.value;
    },
    devices(): UsbDeviceInfo[] {
      return store.devices.value;
    },
    scanning(): boolean {
      return store.scanning.value;
    },
    connecting(): boolean {
      return store.connecting.value;
    },
    log() {
      return store.log.value;
    },
    attachedDs3(): UsbDeviceInfo | undefined {
      return this.devices.find((device) => isKnownDs3Device(device));
    },
    connectionStatus(): string {
      if (this.connecting) {
        return localize('home.connecting');
      }
      if (this.scanning) {
        return localize('home.looking');
      }
      if (store.lastError.value) {
        return store.lastError.value;
      }
      return localize('home.waiting');
    },
    currentLocaleName(): string {
      return localeShortName(this.selectedLocale);
    },
    recentLog() {
      return [...this.log].slice(-8).reverse();
    },
    deviceKeys(): string {
      return this.devices.map((device) => device.key).join('|');
    },
    readyToOpenKey(): string {
      const key = store.connectedDevice.value?.key ?? '';
      return key && store.isKnownDs3.value && !this.connecting ? key : '';
    },
  },
  watch: {
    deviceKeys(): void {
      void this.maybeOpenDs3();
    },
    readyToOpenKey(key: string): void {
      if (key) {
        this.showDevicePage();
      }
    },
  },
  methods: {
    localize(key: string, ...args: string[]): string {
      return localize(key, ...args);
    },
    refreshDevices(): void {
      refreshDevices();
    },
    clearLog(): void {
      clearLog();
    },
    requestPermission(device: UsbDeviceInfo): void {
      void requestPermission(device);
    },
    async chooseLanguage(): Promise<void> {
      const locales: LocalePreference[] = [LOCALE_SYSTEM, ...SUPPORTED_LOCALES];
      const labels: string[] = locales.map((item) => localeName(item));
      const selected = await action({
        title: localize('language.title'),
        cancelButtonText: localize('common.cancel'),
        actions: labels,
      });
      const locale = locales[labels.indexOf(selected)];
      if (!locale || locale === this.selectedLocale) {
        return;
      }

      setLocalePreference(locale);
      this.selectedLocale = locale;
      await alert({
        title: localize('language.changedTitle'),
        message: localize('language.restart'),
        okButtonText: localize('language.done'),
      });
    },
    async onNavigatedTo(): Promise<void> {
      this.homeVisible = true;
      this.showingDevicePage = false;
      if (!debugMode.value) {
        this.autoOpenAttempted.clear();
      }
      refreshDevices();
      await this.maybeOpenDs3();
    },
    onNavigatingFrom(): void {
      this.homeVisible = false;
      this.debugTaps = 0;
    },
    onActionBarTap(): void {
      const now = Date.now();
      this.debugTaps = now - this.lastDebugTapAt > DEBUG_UNLOCK_WINDOW_MS ? 1 : this.debugTaps + 1;
      this.lastDebugTapAt = now;

      if (this.debugTaps < DEBUG_UNLOCK_TAPS) {
        return;
      }

      this.debugTaps = 0;
      toggleDebugMode();

      if (debugMode.value) {
        logInfo('Diagnostic UI shown.');
        refreshDevices();
      } else {
        logInfo('Diagnostic UI hidden.');
      }
    },
    showDevicePage(): void {
      if (!this.homeVisible || this.showingDevicePage) {
        return;
      }
      this.showingDevicePage = true;
      this.$navigateTo(DevicePage);
    },
    async maybeOpenDs3(): Promise<void> {
      if (!this.homeVisible || this.connecting) {
        return;
      }
      if (store.connectedDevice.value && store.isKnownDs3.value) {
        this.showDevicePage();
        return;
      }

      const ds3 = this.devices.find((device) => isKnownDs3Device(device));
      if (!ds3 || this.openingKey === ds3.key || this.autoOpenAttempted.has(ds3.key)) {
        return;
      }

      this.openingKey = ds3.key;
      this.autoOpenAttempted.add(ds3.key);
      try {
        const opened = await this.open(ds3);
        if (!opened) {
          this.autoOpenAttempted.delete(ds3.key);
        }
      } finally {
        this.openingKey = undefined;
      }
    },
    async retryConnection(): Promise<void> {
      this.autoOpenAttempted.clear();
      refreshDevices();
      await this.maybeOpenDs3();
    },
    deviceTitle(device: UsbDeviceInfo): string {
      const name = device.productName?.trim();
      const maker = device.manufacturerName?.trim();
      if (name && maker && !name.toLowerCase().startsWith(maker.toLowerCase())) {
        return `${maker} ${name}`;
      }
      return name || maker || localize('home.unnamedDevice');
    },
    deviceSubtitle(device: UsbDeviceInfo): string {
      const classes = device.interfaces
        .map((iface) => className(iface.interfaceClass))
        .filter((name, index, all) => all.indexOf(name) === index)
        .join(', ');
      return `${hex(device.vendorId, 4)}:${hex(device.productId, 4)}  ${classes || localize('home.noInterfaces')}`;
    },
    isAudioDevice(device: UsbDeviceInfo): boolean {
      return (
        device.deviceClass === CLASS_AUDIO ||
        device.interfaces.some((iface) => iface.interfaceClass === CLASS_AUDIO)
      );
    },
    async open(device: UsbDeviceInfo): Promise<boolean> {
      if (await connect(device)) {
        this.showDevicePage();
        return true;
      }
      return false;
    },
    async openDemo(): Promise<void> {
      if (await connectDemoDevice()) {
        this.showDevicePage();
      }
    },
    time(at: number): string {
      return new Date(at).toTimeString().slice(0, 8);
    },
  },
});
</script>
