<template>
  <GridLayout rows="auto, *">
    <StackLayout row="0" class="p-3 pb-0">
      <StackLayout class="panel">
        <Label class="section-title">{{ localize('topology.summary') }}</Label>
        <Label class="text-sm mono" textWrap="true">{{ summary }}</Label>
        <Label
          v-for="warning in topology?.warnings ?? []"
          :key="warning"
          class="text-xs chip chip-warn mt-2"
          textWrap="true"
        >{{ warning }}</Label>
      </StackLayout>

      <GridLayout columns="*, auto" class="mb-2">
        <Label
          col="0"
          class="section-title"
          verticalAlignment="center"
        >{{ localize('topology.descriptors', String(descriptors.length)) }}</Label>
        <Button col="1" @tap="showHex = !showHex">{{ showHex ? localize('topology.hideBytes') : localize('topology.showBytes') }}</Button>
      </GridLayout>
    </StackLayout>

    <!-- ListView rather than a ScrollView of Labels: a composite DAC reports
         plenty of descriptors and recycling keeps scrolling smooth. -->
    <ListView row="1" class="px-3" :items="descriptors" separatorColor="transparent">
      <template #default="{ item }">
        <StackLayout class="py-2" :marginLeft="item.depth * 12">
          <GridLayout columns="*, auto">
            <Label col="0" class="text-sm" textWrap="true">{{ item.summary }}</Label>
            <Label col="1" class="chip" verticalAlignment="top">{{ item.typeName }}</Label>
          </GridLayout>
          <Label
            v-for="detail in item.details"
            :key="detail"
            class="mono muted"
            textWrap="true"
          >{{ detail }}</Label>
          <Label
            v-if="showHex"
            class="mono muted mt-1"
            textWrap="true"
          >{{ `@${item.offset}  ${item.hexBytes}` }}</Label>
          <StackLayout class="divider" />
        </StackLayout>
      </template>
    </ListView>
  </GridLayout>
</template>

<script setup lang="ts">
import { localize } from '~/localization';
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
    return localize('topology.noDevice');
  }

  const lines = [
    `${hex(device.vendorId, 4)}:${hex(device.productId, 4)}  ${device.productName ?? localize('topology.unnamed')}`,
    store.isKnownDs3.value
      ? localize('topology.recognised')
      : localize('topology.notRecognised'),
  ];

  if (parsed.hidInterfaces.length > 0) {
    lines.push(
      localize(
        'topology.hidInterfaces',
        parsed.hidInterfaces
          .map((hid) => localize(
            'topology.hidInterface',
            String(hid.interfaceNumber),
            String(hid.reportDescriptorLength),
          ))
          .join(', '),
      ),
    );
  } else {
    lines.push(localize('topology.noHid'));
  }

  return lines.join('\n');
});
</script>
