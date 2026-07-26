<template>
  <Frame>
    <Page
      androidOverflowEdge="none"
      @navigatedTo="onNavigatedTo"
      @navigatingFrom="onNavigatingFrom"
    >
      <ActionBar title="Fosi Control Center" />

      <GridLayout v-if="NO_DEBUG_MODE" rows="*, auto, auto, auto, *" class="p-6">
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
          text="Connect your Fosi Audio DS3"
          textAlignment="center"
        />
        <Label
          row="3"
          class="muted mt-2"
          :text="connectionStatus"
          textAlignment="center"
          textWrap="true"
        />
      </GridLayout>

      <ScrollView v-else>
        <StackLayout class="p-4">
          <GridLayout columns="*, auto, auto" class="mb-3">
            <Label
              col="0"
              class="muted text-sm"
              verticalAlignment="center"
              :text="scanning ? 'Scanning...' : `${devices.length} attached`"
            />
            <Button
              col="1"
              class="ghost mr-2"
              text="Demo"
              :isEnabled="!connecting"
              @tap="openDemo"
            />
            <Button col="2" text="Scan" :isEnabled="!scanning" @tap="refreshDevices" />
          </GridLayout>

          <!--
            No USB host on an emulator, so demo mode is the only way to see the
            controls there. Called out explicitly so nobody mistakes simulated
            values for a real device.
          -->
          <StackLayout class="panel">
            <Label class="section-title" text="Demo mode" />
            <Label
              class="text-sm muted"
              text="Opens a simulated DS3 with in-memory state - every control, the EQ curve and the console work, but nothing is sent over USB. Use it on an emulator, or to look around without the DAC plugged in."
              textWrap="true"
            />
          </StackLayout>

          <!-- Platform / hardware cannot do this at all. -->
          <StackLayout v-if="!backendAvailable" class="panel"><Label class="section-title" text="USB unavailable" />
            <Label class="text-sm" :text="unavailableReason" textWrap="true" />
          </StackLayout>

          <template v-else>
            <StackLayout v-if="devices.length === 0" class="panel"><Label class="section-title" text="Nothing attached" />
              <Label
                class="text-sm muted"
                text="Plug the DAC into this phone with a USB OTG adapter, then tap Scan. Android will ask for permission the first time."
                textWrap="true"
              />
            </StackLayout>

            <StackLayout v-else class="panel"><Label class="section-title" :text="`${devices.length} attached device${devices.length === 1 ? '' : 's'}`" />
              <StackLayout>
                <StackLayout v-for="(device, index) in devices" :key="device.key">
                  <StackLayout v-if="index > 0" class="divider" />

                  <GridLayout columns="*, auto" rows="auto, auto, auto">
                    <Label
                      col="0"
                      row="0"
                      class="text-base font-semibold"
                      :text="deviceTitle(device)"
                      textWrap="true"
                    />
                    <Label
                      col="1"
                      row="0"
                      verticalAlignment="center"
                      :class="device.hasPermission ? 'chip chip-on' : 'chip chip-warn'"
                      :text="device.hasPermission ? 'granted' : 'no access'"
                    />

                    <Label
                      col="0"
                      colSpan="2"
                      row="1"
                      class="mono muted mt-1"
                      :text="deviceSubtitle(device)"
                      textWrap="true"
                    />

                    <WrapLayout col="0" colSpan="2" row="2" class="mt-2">
                      <Button
                        class="on mr-2 mb-1"
                        :text="isAudioDevice(device) ? 'Open' : 'Open anyway'"
                        :isEnabled="!connecting"
                        @tap="open(device)"
                      />
                      <Button
                        v-if="!device.hasPermission"
                        class="mr-2 mb-1"
                        text="Request access"
                        @tap="requestPermission(device)"
                      />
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

          <StackLayout v-if="log.length > 0" class="panel"><Label class="section-title" text="Activity" />
            <StackLayout>
              <Label
                v-for="entry in recentLog"
                :key="entry.at + entry.message"
                class="mono"
                :class="entry.level === 'error' ? 'log-error' : 'muted'"
                :text="`${time(entry.at)}  ${entry.message}`"
                textWrap="true"
              />
            </StackLayout>
            <Button class="mt-2" text="Clear" @tap="clearLog" />
          </StackLayout>
        </StackLayout>
      </ScrollView>
    </Page>
  </Frame>
</template>

<script setup lang="ts">
import { computed, watch, $navigateTo } from 'nativescript-vue';

import DevicePage from './DevicePage.vue';
import { NO_DEBUG_MODE } from '~/config';
import { isKnownDs3Device } from '~/devices/fosi-ds3';
import { hex } from '~/usb/bytes';
import { CLASS_AUDIO, className } from '~/usb/constants';
import type { UsbDeviceInfo } from '~/usb';
import { usb } from '~/usb';
import {
  clearLog,
  connect,
  connectDemoDevice,
  refreshDevices,
  requestPermission,
  store,
} from '~/store/usb-store';

const backend = usb();
const backendAvailable = backend.available;
const unavailableReason =
  backend.unavailableReason ?? 'USB host access is not available on this device.';

const devices = store.devices;
const scanning = store.scanning;
const connecting = store.connecting;
const log = store.log;
const connectionStatus = computed(() => {
  if (connecting.value) {
    return 'Connecting to DS3...';
  }
  if (scanning.value) {
    return 'Looking for a DS3...';
  }
  if (store.lastError.value) {
    return store.lastError.value;
  }
  return 'Waiting for a DS3 to be connected by USB';
});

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
  if (NO_DEBUG_MODE) {
    autoOpenAttempted.clear();
  }
  refreshDevices();
  await maybeOpenDs3();
}

function onNavigatingFrom(): void {
  homeVisible = false;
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
  return name || maker || 'Unnamed USB device';
}

function deviceSubtitle(device: UsbDeviceInfo): string {
  const classes = device.interfaces
    .map((iface) => className(iface.interfaceClass))
    .filter((name, index, all) => all.indexOf(name) === index)
    .join(', ');
  return `${hex(device.vendorId, 4)}:${hex(device.productId, 4)}  ${classes || 'no interfaces reported'}`;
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

function openDemo(): void {
  if (connectDemoDevice()) {
    showDevicePage();
  }
}

function time(at: number): string {
  return new Date(at).toTimeString().slice(0, 8);
}
</script>
