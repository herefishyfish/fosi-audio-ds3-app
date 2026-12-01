<template>
  <ScrollView>
    <StackLayout class="p-3">
      <StackLayout v-if="!inUac1Mode && !uac2Dismissed" class="panel">
        <GridLayout columns="*, auto" rows="auto">
          <Label col="0" class="section-title chip-warn" :text="localize('controls.uac2Title')" />
          <Label
            col="1"
            class="chip dismiss"
            verticalAlignment="top"
            :text="localize('common.dismiss')"
            @tap="dismissNotice(NOTICE.uac2Limited)"
          />
        </GridLayout>
        <Label
          class="text-sm muted"
          textWrap="true"
          :text="localize('controls.uac2Help')"
        />
      </StackLayout>

      <!-- The converse: what UAC 1.0 costs you. -->
      <StackLayout
        v-else-if="inUac1Mode && !uac1Dismissed"
        class="panel"
      >
        <GridLayout columns="*, auto" rows="auto">
          <Label col="0" class="section-title chip-warn" :text="localize('controls.uac1Title')" />
          <Label
            col="1"
            class="chip dismiss"
            verticalAlignment="top"
            :text="localize('common.dismiss')"
            @tap="dismissNotice(NOTICE.uac1Limited)"
          />
        </GridLayout>
        <Label
          class="text-sm muted"
          textWrap="true"
          :text="localize('controls.uac1Help')"
        />
      </StackLayout>

      <StackLayout v-if="lastError" class="panel">
        <Label class="section-title" :text="localize('controls.lastError')" />
        <Label class="log-error text-sm" textWrap="true" :text="lastError" />
      </StackLayout>

      <StackLayout v-if="groupNames.length === 0" class="panel">
        <Label class="section-title" :text="localize('controls.noControls')" />
        <Label
          class="text-sm muted"
          textWrap="true"
          :text="localize('controls.noControlsHelp')"
        />
      </StackLayout>

      <StackLayout v-for="groupName in groupNames" :key="groupName" class="panel">
        <Label class="section-title" :text="localize(`settings.${groupName}`)" />
        <SettingRow
          v-for="settingKey in keysForGroup(groupName)"
          :key="settingKey"
          :live="settingFor(settingKey)"
          :writeHandler="handleWrite"
        />
      </StackLayout>
    </StackLayout>
  </ScrollView>
</template>

<script setup lang="ts">
import { confirm } from '@nativescript/core';
import { localize } from '~/localization';
import { computed } from 'nativescript-vue';

import SettingRow from '../ui/SettingRow.vue';
import {
  DS3_UAC1_MODE,
  DS3_UPSAMPLE_MIN_FIRMWARE,
  firmwareAtLeast,
} from '~/devices/ds3-protocol';
import { NOTICE, dismissNotice, dismissedNotices } from '~/store/preferences';
import type { LiveSetting, SettingWritePayload } from '~/store/usb-store';
import { refreshSetting, store, writeSetting } from '~/store/usb-store';

const lastError = computed(() => store.lastError.value);
const inUac1Mode = computed(() => store.inUac1.value);
const uac2Dismissed = computed(() => dismissedNotices.value.uac2Limited);
const uac1Dismissed = computed(() => dismissedNotices.value.uac1Limited);

const CONTROL_LAYOUT = {
  'ds3.volume': { group: 'Sound', order: 10 },
  'ds3.gainMode': { group: 'Sound', order: 20 },
  'ds3.filterMode': { group: 'Sound', order: 30 },
  'ds3.upsample': { group: 'Sound', order: 40 },
  'ds3.gameMode': { group: 'Sound', order: 50 },
  'ds3.ledSwitch': { group: 'Device', order: 60 },
  'ds3.sampleFormat': { group: 'Device', order: 70 },
  'ds3.uacMode': { group: 'Device', order: 80 },
  'ds3.firmware': { group: 'Device', order: 90 },
} as Record<string, { group: string; order: number }>;

const GROUP_ORDER = ['Sound', 'Device'];
let volumeWarningOpen = false;
let pendingHighVolume: number | undefined;

const groups = computed(() => {
  const byName = new Map<string, LiveSetting[]>();
  const allSettings = store.settings.value;
  const uac = allSettings['ds3.uacMode'];
  const inUac1 = Boolean(uac && !uac.error && Number(uac.value) === DS3_UAC1_MODE);

  const firmware = allSettings['ds3.firmware'];
  const firmwareVersion = firmware && !firmware.error ? String(firmware.value) : undefined;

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
    const live = allSettings[key];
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

const groupNames = computed(() => groups.value.map((group) => group.name));

function keysForGroup(groupName: string): string[] {
  const group = groups.value.find((item) => item.name === groupName);
  return group ? group.settings.map((item) => item.setting.key) : [];
}

function settingFor(key: string): LiveSetting {
  return store.settings.value[key]!;
}

function handleWrite(payload: SettingWritePayload): void {
  void onWrite(payload);
}

async function onWrite(payload: SettingWritePayload): Promise<void> {
  const key = payload.key;
  let value = payload.value;

  if (key === 'ds3.volume' && Number(value) > 50) {
    const current = store.settings.value[key];
    if (!current || Number(current.value) <= 50) {
      pendingHighVolume = Number(value);
      if (volumeWarningOpen) {
        return;
      }
      volumeWarningOpen = true;
      const accepted = await confirm({
        title: localize('controls.highVolume'),
        message: localize('controls.highVolumeWarning'),
        okButtonText: localize('controls.continue'),
        cancelButtonText: localize('common.cancel'),
      });
      volumeWarningOpen = false;
      const requestedVolume = pendingHighVolume;
      pendingHighVolume = undefined;
      if (!accepted) {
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
    if (Number(store.settings.value[key]?.value) === Number(value)) {
      return;
    }
    const modeName = Number(value) === DS3_UAC1_MODE ? 'UAC 1.0' : 'UAC 2.0';
    const accepted = await confirm({
      title: localize('controls.switchTitle', modeName),
      message: localize('controls.switchWarning'),
      okButtonText: localize('controls.switchReconnect'),
      cancelButtonText: localize('common.cancel'),
    });
    if (!accepted) {
      return;
    }
  }

  await writeSetting(key, value);
}
</script>
