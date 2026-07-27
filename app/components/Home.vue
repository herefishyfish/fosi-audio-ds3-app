<template>
  <Frame>
    <Page
      androidOverflowEdge="none"
      @navigatedTo="onNavigatedTo"
      @navigatingFrom="onNavigatingFrom"
    >
      <ActionBar :title="localize('app.name')" @tap="onActionBarTap" />

      <GridLayout v-if="!debugMode" rows="*, auto, auto, auto, auto, *" class="p-6">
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
        >{{ localize('home.connectTitle') }}</Label>
        <Label
          row="3"
          class="muted mt-2"
          textAlignment="center"
          textWrap="true"
        >{{ connectionStatus }}</Label>
        <Button
          v-if="backendAvailable && attachedDs3"
          row="4"
          class="mt-4"
          :isEnabled="!connecting && !scanning"
          @tap="retryConnection"
        >{{ localize('home.connect') }}</Button>
      </GridLayout>

      <ScrollView v-else>
        <StackLayout class="p-4">
          <GridLayout columns="*, auto, auto, auto" class="mb-3">
            <Label
              col="0"
              class="muted text-sm"
              verticalAlignment="center"
            >{{ scanning ? localize('home.scanning') : localize('home.attached', String(devices.length)) }}</Label>
            <Button
              col="1"
              class="ghost mr-2"
              @tap="chooseLanguage"
            >{{ currentLocaleName }}</Button>
            <Button
              col="2"
              class="ghost mr-2"
              :isEnabled="!connecting"
              @tap="openDemo"
            >{{ localize('home.demo') }}</Button>
            <Button col="3" :isEnabled="!scanning" @tap="refreshDevices">{{ localize('home.scan') }}</Button>
          </GridLayout>

          <!--
            No USB host on an emulator, so demo mode is the only way to see the
            controls there. Called out explicitly so nobody mistakes simulated
            values for a real device.
          -->
          <StackLayout class="panel">
            <Label class="section-title">{{ localize('home.demoMode') }}</Label>
            <Label
              class="text-sm muted"
              textWrap="true"
            >{{ localize('home.demoHelp') }}</Label>
          </StackLayout>

          <!-- Platform / hardware cannot do this at all. -->
          <StackLayout v-if="!backendAvailable" class="panel"><Label class="section-title">{{ localize('home.usbUnavailable') }}</Label>
            <Label class="text-sm" textWrap="true">{{ unavailableReason }}</Label>
          </StackLayout>

          <template v-else>
            <StackLayout v-if="devices.length === 0" class="panel"><Label class="section-title">{{ localize('home.nothingAttached') }}</Label>
              <Label
                class="text-sm muted"
                textWrap="true"
              >{{ localize('home.nothingAttachedHelp') }}</Label>
            </StackLayout>

            <StackLayout v-else class="panel"><Label class="section-title">{{ localize('home.attachedDevices', String(devices.length)) }}</Label>
              <StackLayout>
                <StackLayout v-for="(device, index) in devices" :key="device.key">
                  <StackLayout v-if="index > 0" class="divider" />

                  <GridLayout columns="*, auto" rows="auto, auto, auto">
                    <Label
                      col="0"
                      row="0"
                      class="text-base font-semibold"
                      textWrap="true"
                    >{{ deviceTitle(device) }}</Label>
                    <Label
                      col="1"
                      row="0"
                      verticalAlignment="center"
                      :class="device.hasPermission ? 'chip chip-on' : 'chip chip-warn'"
                    >{{ device.hasPermission ? localize('home.granted') : localize('home.noAccess') }}</Label>

                    <Label
                      col="0"
                      colSpan="2"
                      row="1"
                      class="mono muted mt-1"
                      textWrap="true"
                    >{{ deviceSubtitle(device) }}</Label>

                    <WrapLayout col="0" colSpan="2" row="2" class="mt-2">
                      <Button
                        class="on mr-2 mb-1"
                        :isEnabled="!connecting"
                        @tap="open(device)"
                      >{{ isAudioDevice(device) ? localize('home.open') : localize('home.openAnyway') }}</Button>
                      <Button
                        v-if="!device.hasPermission"
                        class="mr-2 mb-1"
                        @tap="requestPermission(device)"
                      >{{ localize('home.requestAccess') }}</Button>
                    </WrapLayout>
                  </GridLayout>
                </StackLayout>
              </StackLayout>
            </StackLayout>

            <!-- <StackLayout class="panel"><Label class="section-title" text="How this works" />
              <Label
                class="text-sm muted"
                text="This app drives the Fosi Audio DS3 over its own HID protocol - the same commands Fosi's web control centre uses. Volume, digital filter, EQ presets, the 8-band PEQ, upsampling and gain are all read from and written to the device directly."
                textWrap="true"
              />
            </StackLayout> -->
          </template>

          <StackLayout v-if="log.length > 0" class="panel"><Label class="section-title">{{ localize('home.activity') }}</Label>
            <StackLayout>
              <Label
                v-for="entry in recentLog"
                :key="entry.at + entry.message"
                class="mono"
                :class="entry.level === 'error' ? 'log-error' : 'muted'"
                textWrap="true"
              >{{ `${time(entry.at)}  ${entry.message}` }}</Label>
            </StackLayout>
            <Button class="mt-2" @tap="clearLog">{{ localize('common.clear') }}</Button>
          </StackLayout>
        </StackLayout>
      </ScrollView>
    </Page>
  </Frame>
</template>

<script setup lang="ts">
import { action, alert } from '@nativescript/core';
import { computed, ref, watch, $navigateTo } from 'nativescript-vue';

import DevicePage from './DevicePage.vue';
import {
  DEBUG_UNLOCK_TAPS,
  DEBUG_UNLOCK_WINDOW_MS,
  debugMode,
  toggleDebugMode,
} from '~/config';
import { isKnownDs3Device } from '~/devices/fosi-ds3';
import { hex } from '~/usb/bytes';
import { CLASS_AUDIO, className } from '~/usb/constants';
import type { UsbDeviceInfo } from '~/usb';
import { usb } from '~/usb';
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

const backend = usb();
const backendAvailable = backend.available;
const unavailableReason =
  backend.unavailableReason ?? localize('home.usbUnavailableFallback');

const devices = store.devices;
const scanning = store.scanning;
const connecting = store.connecting;
const log = store.log;
const attachedDs3 = computed(() =>
  devices.value.find((device) => isKnownDs3Device(device)),
);
const connectionStatus = computed(() => {
  if (connecting.value) {
    return localize('home.connecting');
  }
  if (scanning.value) {
    return localize('home.looking');
  }
  if (store.lastError.value) {
    return store.lastError.value;
  }
  return localize('home.waiting');
});
const selectedLocale = ref<LocalePreference>(localePreference());
const currentLocaleName = computed(() => localeShortName(selectedLocale.value));

async function chooseLanguage(): Promise<void> {
  const locales: LocalePreference[] = [LOCALE_SYSTEM, ...SUPPORTED_LOCALES];
  const labels = locales.map(localeName);
  const selected = await action({
    title: localize('language.title'),
    cancelButtonText: localize('common.cancel'),
    actions: labels,
  });
  const locale = locales[labels.indexOf(selected)];
  if (!locale || locale === selectedLocale.value) {
    return;
  }

  setLocalePreference(locale);
  selectedLocale.value = locale;
  await alert({
    title: localize('language.changedTitle'),
    message: localize('language.restart'),
    okButtonText: localize('language.done'),
  });
}

/** Newest first, capped - the full history lives on the console screen. */
const recentLog = computed(() => [...log.value].slice(-8).reverse());

const autoOpenAttempted = new Set<string>();
let openingKey: string | undefined;
let homeVisible = false;
let showingDevicePage = false;

async function onNavigatedTo(): Promise<void> {
  homeVisible = true;
  showingDevicePage = false;
  // Devices come and go while the app is backgrounded, and returning from the
  // device page should show a fresh list.
  if (!debugMode.value) {
    autoOpenAttempted.clear();
  }
  refreshDevices();
  await maybeOpenDs3();
}

function onNavigatingFrom(): void {
  homeVisible = false;
  debugTaps = 0;
}

/**
 * Ten taps on the action bar show the diagnostic UI, and ten more put it away.
 *
 * Deliberately unannounced and with no partial feedback: it exists so a log can be
 * pulled off an install that is already misbehaving. The layout swapping underneath
 * is the confirmation, in both directions.
 */
let debugTaps = 0;
let lastDebugTapAt = 0;

function onActionBarTap(): void {
  const now = Date.now();
  debugTaps = now - lastDebugTapAt > DEBUG_UNLOCK_WINDOW_MS ? 1 : debugTaps + 1;
  lastDebugTapAt = now;

  if (debugTaps < DEBUG_UNLOCK_TAPS) {
    return;
  }

  debugTaps = 0;
  toggleDebugMode();

  if (debugMode.value) {
    logInfo('Diagnostic UI shown.');
    // The list is normally only read on page show, and this page is already shown.
    refreshDevices();
  } else {
    logInfo('Diagnostic UI hidden.');
  }
}

function showDevicePage(): void {
  if (!homeVisible || showingDevicePage) {
    return;
  }
  showingDevicePage = true;
  $navigateTo(DevicePage);
}

async function maybeOpenDs3(): Promise<void> {
  if (!homeVisible) {
    return;
  }
  if (connecting.value) {
    return;
  }
  if (store.connectedDevice.value && store.isKnownDs3.value) {
    showDevicePage();
    return;
  }

  const ds3 = devices.value.find((device) => isKnownDs3Device(device));
  if (!ds3 || openingKey === ds3.key || autoOpenAttempted.has(ds3.key)) {
    return;
  }

  openingKey = ds3.key;
  autoOpenAttempted.add(ds3.key);
  try {
    const opened = await open(ds3);
    if (!opened) {
      // Allow a later page visit/reattachment to try again after a denied
      // permission request or transient open failure.
      autoOpenAttempted.delete(ds3.key);
    }
  } finally {
    openingKey = undefined;
  }
}

async function retryConnection(): Promise<void> {
  autoOpenAttempted.clear();
  refreshDevices();
  await maybeOpenDs3();
}

watch(
  () => devices.value.map((device) => device.key).join('|'),
  () => {
    void maybeOpenDs3();
  },
);

watch(
  () => [
    store.connectedDevice.value?.key,
    store.isKnownDs3.value,
    connecting.value,
  ] as const,
  ([deviceKey, knownDs3, isConnecting]) => {
    if (deviceKey && knownDs3 && !isConnecting) {
      showDevicePage();
    }
  },
);

function deviceTitle(device: UsbDeviceInfo): string {
  const name = device.productName?.trim();
  const maker = device.manufacturerName?.trim();
  if (name && maker && !name.toLowerCase().startsWith(maker.toLowerCase())) {
    return `${maker} ${name}`;
  }
  return name || maker || localize('home.unnamedDevice');
}

function deviceSubtitle(device: UsbDeviceInfo): string {
  const classes = device.interfaces
    .map((iface) => className(iface.interfaceClass))
    .filter((name, index, all) => all.indexOf(name) === index)
    .join(', ');
  return `${hex(device.vendorId, 4)}:${hex(device.productId, 4)}  ${classes || localize('home.noInterfaces')}`;
}

function isAudioDevice(device: UsbDeviceInfo): boolean {
  return (
    device.deviceClass === CLASS_AUDIO ||
    device.interfaces.some((iface) => iface.interfaceClass === CLASS_AUDIO)
  );
}

async function open(device: UsbDeviceInfo): Promise<boolean> {
  if (await connect(device)) {
    showDevicePage();
    return true;
  }
  return false;
}

async function openDemo(): Promise<void> {
  if (await connectDemoDevice()) {
    showDevicePage();
  }
}

function time(at: number): string {
  return new Date(at).toTimeString().slice(0, 8);
}
</script>
