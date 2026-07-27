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

      <!--
        Explain the missing controls rather than just hiding them. Both notices
        describe why a control is absent rather than reporting a fault, so they are
        dismissable for good - the dismissal is remembered across launches, see
        `~/store/preferences.ts`. Anything describing an actual error is not.
      -->
      <StackLayout v-if="!inUac1Mode && !dismissedNotices.uac2Limited" class="panel">
        <GridLayout columns="*, auto" rows="auto">
          <Label col="0" class="section-title chip-warn" text="UAC 2.0 - no game mode" />
          <Label
            col="1"
            class="chip dismiss"
            text="Dismiss"
            verticalAlignment="top"
            @tap="dismissNotice(NOTICE.uac2Limited)"
          />
        </GridLayout>
        <Label
          class="text-sm muted"
          text="UAC 2.0 gives you the EQ, the digital filter and upsampling. Game mode is UAC 1.0 only - switch USB audio mode below to use it."
          textWrap="true"
        />
      </StackLayout>

      <!-- The converse: what UAC 1.0 costs you. -->
      <StackLayout
        v-else-if="inUac1Mode && !dismissedNotices.uac1Limited"
        class="panel"
      >
        <GridLayout columns="*, auto" rows="auto">
          <Label col="0" class="section-title chip-warn" text="UAC 1.0 - game mode only" />
          <Label
            col="1"
            class="chip dismiss"
            text="Dismiss"
            verticalAlignment="top"
            @tap="dismissNotice(NOTICE.uac1Limited)"
          />
        </GridLayout>
        <Label
          class="text-sm muted"
          text="UAC 1.0 gives you game mode, and nothing else. The EQ, the digital filter and upsampling all need UAC 2.0 - the DAC ignores them here without reporting an error. Volume and gain work in both."
          textWrap="true"
        />
      </StackLayout>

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
import {
  DS3_UAC1_MODE,
  DS3_UPSAMPLE_MIN_FIRMWARE,
  firmwareAtLeast,
} from '~/devices/ds3-protocol';
import { NOTICE, dismissNotice, dismissedNotices } from '~/store/preferences';
import type { LiveSetting } from '~/store/usb-store';
import { refreshSetting, store, writeSetting } from '~/store/usb-store';

const lastError = store.lastError;
const inUac1Mode = computed(() => store.inUac1.value);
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

/**
 * Controls the DS3 only honours in UAC 1.0.
 *
 * In UAC 2.0 the device responds to volume and gain only; the filter, upsampling,
 * game mode and EQ all stop taking effect. Fosi's control centre agrees - it
 * renders its filter control behind `currentUacMode === 0` and its upsample switch
 * behind `currentUacMode === 0 && firmware >= 1.4.9`.
 */
const groups = computed(() => {
  const byName = new Map<string, LiveSetting[]>();
  const uac = store.settings.get('ds3.uacMode');
  const inUac1 = Boolean(uac && !uac.error && Number(uac.value) === DS3_UAC1_MODE);

  const firmware = store.settings.get('ds3.firmware');
  const firmwareVersion = firmware && !firmware.error ? String(firmware.value) : undefined;

  // UAC 1.0 buys game mode and costs everything else. The EQ is gated on the tab
  // rather than here, since it is not one of these rows.
  const unavailable = new Set<string>();
  if (inUac1) {
    unavailable.add('ds3.filterMode');
    unavailable.add('ds3.upsample');
  } else {
    unavailable.add('ds3.gameMode');
    if (!firmwareAtLeast(firmwareVersion, DS3_UPSAMPLE_MIN_FIRMWARE)) {
      unavailable.add('ds3.upsample');
    }
  }

  for (const key of store.settingOrder.value) {
    const live = store.settings.get(key);
    if (!live) {
      continue;
    }
    if (unavailable.has(key)) {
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
        await refreshSetting(key);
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
    const modeName = Number(value) === DS3_UAC1_MODE ? 'UAC 1.0' : 'UAC 2.0';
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

  await writeSetting(key, value);
}
</script>
