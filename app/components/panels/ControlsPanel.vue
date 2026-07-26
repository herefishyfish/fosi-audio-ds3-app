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
import { computed } from 'nativescript-vue';

import SettingRow from '../ui/SettingRow.vue';
import { fosiDs3Profile } from '~/devices';
import type { LiveSetting } from '~/store/usb-store';
import { store, writeSetting } from '~/store/usb-store';

const lastError = store.lastError;
const notes = computed(() => (store.isKnownDs3.value ? fosiDs3Profile.notes : []));

/** Fixed group order so the screen does not reshuffle between reads. */
const GROUP_ORDER = ['DS3', 'DS3 status'];

const groups = computed(() => {
  const byName = new Map<string, LiveSetting[]>();

  for (const key of store.settingOrder.value) {
    const live = store.settings.get(key);
    if (!live) {
      continue;
    }
    const bucket = byName.get(live.setting.group);
    if (bucket) {
      bucket.push(live);
    } else {
      byName.set(live.setting.group, [live]);
    }
  }

  return Array.from(byName.entries())
    .map(([name, settings]) => ({ name, settings }))
    .sort((a, b) => {
      const ai = GROUP_ORDER.indexOf(a.name);
      const bi = GROUP_ORDER.indexOf(b.name);
      if (ai === -1 && bi === -1) return a.name.localeCompare(b.name);
      if (ai === -1) return 1;
      if (bi === -1) return -1;
      return ai - bi;
    });
});

function onWrite(key: string, value: number | boolean): void {
  writeSetting(key, value);
}
</script>
