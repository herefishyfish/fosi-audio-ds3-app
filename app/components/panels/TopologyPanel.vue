<template>
  <GridLayout rows="auto, *">
    <StackLayout row="0" class="p-3 pb-0">
      <StackLayout class="panel">
        <Label class="section-title" :text="localize('topology.summary')" />
        <Label class="text-sm mono" textWrap="true" :text="summary" />
        <Label
          v-for="warning in warnings"
          :key="warning"
          class="text-xs chip chip-warn mt-2"
          textWrap="true"
          :text="warning"
        />
      </StackLayout>

      <GridLayout columns="*, auto" class="mb-2">
        <Label
          col="0"
          class="section-title"
          verticalAlignment="center"
          :text="localize('topology.descriptors', String(descriptors.length))"
        />
        <Button
          col="1"
          :text="showHex ? localize('topology.hideBytes') : localize('topology.showBytes')"
          @tap="showHex = !showHex"
        />
      </GridLayout>
    </StackLayout>

    <!-- ListView rather than a ScrollView of Labels: a composite DAC reports
         plenty of descriptors and recycling keeps scrolling smooth. -->
    <ListView row="1" class="px-3" :items="descriptors" separatorColor="transparent">
      <template #default="{ item }">
        <StackLayout class="py-2" :marginLeft="item.depth * 12">
          <GridLayout columns="*, auto">
            <Label col="0" class="text-sm" textWrap="true" :text="item.summary" />
            <Label col="1" class="chip" verticalAlignment="top" :text="item.typeName" />
          </GridLayout>
          <Label
            v-if="item.details.length > 0"
            class="mono muted"
            textWrap="true"
            :text="item.details.join('\n')"
          />
          <Label
            v-if="showHex"
            class="mono muted mt-1"
            textWrap="true"
            :text="`@${item.offset}  ${item.hexBytes}`"
          />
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
const warnings = computed(() => topology.value?.warnings ?? []);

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
