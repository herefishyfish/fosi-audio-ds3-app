<template>
  <GridLayout rows="auto, *">
    <StackLayout row="0" class="p-3 pb-0">
      <StackLayout class="panel">
        <Label class="section-title" text="Summary" />
        <Label class="text-sm mono" :text="summary" textWrap="true" />
        <Label
          v-for="warning in topology?.warnings ?? []"
          :key="warning"
          class="text-xs chip chip-warn mt-2"
          :text="warning"
          textWrap="true"
        />
      </StackLayout>

      <GridLayout columns="*, auto" class="mb-2">
        <Label
          col="0"
          class="section-title"
          :text="`Descriptors (${descriptors.length})`"
          verticalAlignment="center"
        />
        <Button col="1" :text="showHex ? 'Hide bytes' : 'Show bytes'" @tap="showHex = !showHex" />
      </GridLayout>
    </StackLayout>

    <!-- ListView rather than a ScrollView of Labels: a composite DAC reports
         plenty of descriptors and recycling keeps scrolling smooth. -->
    <ListView row="1" class="px-3" :items="descriptors" separatorColor="transparent">
      <template #default="{ item }">
        <StackLayout class="py-2" :marginLeft="item.depth * 12">
          <GridLayout columns="*, auto">
            <Label col="0" class="text-sm" :text="item.summary" textWrap="true" />
            <Label col="1" class="chip" :text="item.typeName" verticalAlignment="top" />
          </GridLayout>
          <Label
            v-for="detail in item.details"
            :key="detail"
            class="mono muted"
            :text="detail"
            textWrap="true"
          />
          <Label
            v-if="showHex"
            class="mono muted mt-1"
            :text="`@${item.offset}  ${item.hexBytes}`"
            textWrap="true"
          />
          <StackLayout class="divider" />
        </StackLayout>
      </template>
    </ListView>
  </GridLayout>
</template>

<script setup lang="ts">
import { computed, ref } from 'nativescript-vue';

import { hex } from '~/usb/bytes';
import { store } from '~/store/usb-store';

const showHex = ref(false);
const topology = store.topology;

const descriptors = computed(() => topology.value?.descriptors ?? []);

const summary = computed(() => {
  const parsed = topology.value;
  const device = store.connectedDevice.value;
  if (!parsed || !device) {
    return 'No device connected.';
  }

  const lines = [
    `${hex(device.vendorId, 4)}:${hex(device.productId, 4)}  ${device.productName ?? 'unnamed'}`,
    store.isKnownDs3.value ? 'Recognised as a Fosi Audio DS3' : 'Not a recognised DS3',
  ];

  if (parsed.hidInterfaces.length > 0) {
    lines.push(
      `HID interfaces: ${parsed.hidInterfaces
        .map((hid) => `${hid.interfaceNumber} (report descriptor ${hid.reportDescriptorLength} bytes)`)
        .join(', ')}`,
    );
  } else {
    lines.push('HID interfaces: none - the DS3 protocol needs one');
  }

  return lines.join('\n');
});
</script>
