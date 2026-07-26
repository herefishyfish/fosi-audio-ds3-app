<template>
  <ScrollView>
    <StackLayout class="p-3">
      <!-- <StackLayout v-if="notes.length > 0" class="panel">
        <Label class="section-title" text="Fosi Audio DS3" />
        <Label
          v-for="note in notes"
          :key="note"
          class="text-sm muted mb-1"
          :text="`- ${note}`"
          textWrap="true"
        />
      </StackLayout> -->

      <StackLayout v-if="lastError" class="panel">
        <Label class="section-title" text="Last error" />
        <Label class="log-error text-sm" :text="lastError" textWrap="true" />
      </StackLayout>

      <StackLayout v-if="groups.length === 0" class="panel">
        <Label class="section-title" text="No controls" />
        <Label
          class="text-sm muted"
          text="No DS3 controls could be read. Check the Topology tab for the HID interface, and the Console tab to talk to it directly."
          textWrap="true"
        />
      </StackLayout>

      <StackLayout v-for="group in groups" :key="group.name" class="panel">
        <Label class="section-title" :text="group.name" />
        <SettingRow
          v-for="live in group.settings"
          :key="live.setting.key"
          :live="live"
          @write="onWrite"
        />
      </StackLayout>
    </StackLayout>
  </ScrollView>
</template>

<script setup lang="ts">
import { confirm } from '@nativescript/core';
import { computed } from 'nativescript-vue';

import SettingRow from '../ui/SettingRow.vue';
import { fosiDs3Profile } from '~/devices';
import type { LiveSetting } from '~/store/usb-store';
import { refreshSetting, store, writeSetting } from '~/store/usb-store';

const lastError = store.lastError;
const notes = computed(() => (store.isKnownDs3.value ? fosiDs3Profile.notes : []));

/**
 * Mobile display order: frequent sound controls first, device-level and
 * disruptive controls second, read-only firmware information last.
 */
const CONTROL_LAYOUT: Record<string, { group: string; order: number }> = {
  'ds3.volume': { group: 'Sound', order: 10 },
  'ds3.gainMode': { group: 'Sound', order: 20 },
  'ds3.filterMode': { group: 'Sound', order: 30 },
  'ds3.upsample': { group: 'Sound', order: 40 },
  'ds3.gameMode': { group: 'Sound', order: 50 },
  'ds3.ledSwitch': { group: 'Device', order: 60 },
  'ds3.sampleFormat': { group: 'Device', order: 70 },
  'ds3.uacMode': { group: 'Device', order: 80 },
  'ds3.firmware': { group: 'Device', order: 90 },
};

const GROUP_ORDER = ['Sound', 'Device'];
let volumeWarningOpen = false;
let pendingHighVolume: number | undefined;

const groups = computed(() => {
  const byName = new Map<string, LiveSetting[]>();
  const uac = store.settings.get('ds3.uacMode');
  const gameModeAvailable = Boolean(uac && !uac.error && Number(uac.value) === 0);

  for (const key of store.settingOrder.value) {
    const live = store.settings.get(key);
    if (!live) {
      continue;
    }
    if (key === 'ds3.gameMode' && !gameModeAvailable) {
      continue;
    }
    const groupName = CONTROL_LAYOUT[key]?.group ?? live.setting.group;
    const bucket = byName.get(groupName);
    if (bucket) {
      bucket.push(live);
    } else {
      byName.set(groupName, [live]);
    }
  }

  return Array.from(byName.entries())
    .map(([name, settings]) => ({
      name,
      settings: settings.sort((a, b) =>
        (CONTROL_LAYOUT[a.setting.key]?.order ?? Number.MAX_SAFE_INTEGER) -
        (CONTROL_LAYOUT[b.setting.key]?.order ?? Number.MAX_SAFE_INTEGER),
      ),
    }))
    .sort((a, b) => {
      const ai = GROUP_ORDER.indexOf(a.name);
      const bi = GROUP_ORDER.indexOf(b.name);
      if (ai === -1 && bi === -1) return a.name.localeCompare(b.name);
      if (ai === -1) return 1;
      if (bi === -1) return -1;
      return ai - bi;
    });
});

async function onWrite(key: string, value: number | boolean): Promise<void> {
  if (key === 'ds3.volume' && Number(value) > 50) {
    const current = store.settings.get(key);
    if (!current || Number(current.value) <= 50) {
      pendingHighVolume = Number(value);
      if (volumeWarningOpen) {
        return;
      }
      volumeWarningOpen = true;
      const accepted = await confirm({
        title: 'High volume',
        message:
          'Volume above 50 may be unexpectedly loud and could damage hearing, headphones, or speakers.',
        okButtonText: 'Continue',
        cancelButtonText: 'Cancel',
      });
      volumeWarningOpen = false;
      const requestedVolume = pendingHighVolume;
      pendingHighVolume = undefined;
      if (!accepted) {
        // Replace the live value so the native slider snaps back to the volume
        // the device still has.
        refreshSetting(key);
        return;
      }
      if (requestedVolume === undefined) {
        return;
      }
      value = requestedVolume;
    }
  }

  if (key === 'ds3.uacMode') {
    if (Number(store.settings.get(key)?.value) === Number(value)) {
      return;
    }
    const modeName = Number(value) === 0 ? 'UAC 1.0' : 'UAC 2.0';
    const accepted = await confirm({
      title: `Switch to ${modeName}?`,
      message:
        'The DS3 will disconnect from USB briefly. Audio playback will stop while the app waits for the device to restart and reconnect.',
      okButtonText: 'Switch and reconnect',
      cancelButtonText: 'Cancel',
    });
    if (!accepted) {
      return;
    }
  }

  if (key === 'ds3.gameMode') {
    if (Number(store.settings.get(key)?.value) === Number(value)) {
      return;
    }
    const modeNames = ['None', 'FPS', '7.1'];
    const modeName = modeNames[Number(value)] ?? 'selected';
    const accepted = await confirm({
      title: `Switch to ${modeName} mode?`,
      message:
        'The DS3 must restart to keep this game mode. Audio playback will stop and the device will disconnect briefly while the app waits for it to reconnect.',
      okButtonText: 'Change and restart',
      cancelButtonText: 'Cancel',
    });
    if (!accepted) {
      return;
    }
  }

  writeSetting(key, value);
}
</script>
