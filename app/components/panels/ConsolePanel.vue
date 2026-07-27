<template>
  <ScrollView>
    <StackLayout class="p-3">
      <StackLayout class="panel">
        <Label class="section-title">{{ localize('console.readBeforeWrite') }}</Label>
        <Label
          class="text-sm muted"
          textWrap="true"
        >{{ localize('console.warning') }}</Label>
        <Label
          class="text-sm chip chip-warn mt-2"
          textWrap="true"
        >{{ localize('console.blocked', unsafeRangeLabel, unsafeNames) }}</Label>
      </StackLayout>

      <!-- DS3 protocol console: send a named command with a hex payload. -->
      <StackLayout class="panel">
        <Label class="section-title">{{ localize('console.commandTitle') }}</Label>
        <Label
          v-if="!ds3Ready"
          class="text-sm log-error"
          textWrap="true"
        >{{ localize('console.notConnected') }}</Label>

        <template v-else>
          <Label class="muted text-xs">{{ localize('console.command') }}</Label>
          <WrapLayout class="mb-2">
            <Button
              v-for="entry in readCommands"
              :key="entry.name"
              class="mr-1 mb-1"
              :class="entry.value === command ? 'on' : ''"
              @tap="command = entry.value"
            >{{ entry.label }}</Button>
          </WrapLayout>

          <Label class="muted text-xs">{{ localize('console.payload') }}</Label>
          <TextField v-model="payload" hint="00" autocapitalizationType="none" />

          <Label class="mono muted mt-2" textWrap="true">{{ packetPreview }}</Label>

          <WrapLayout class="mt-2">
            <Button class="mr-1 on" @tap="sendDs3(true)">{{ localize('console.sendRead') }}</Button>
            <Button class="ghost" @tap="sendDs3(false)">{{ localize('console.sendOnly') }}</Button>
          </WrapLayout>
        </template>
      </StackLayout>

      <!-- Raw HID, for when the protocol layer itself is suspect. -->
      <StackLayout v-if="hidInterfaces.length > 0" class="panel">
        <Label class="section-title">{{ localize('console.rawHid') }}</Label>
        <WrapLayout class="mb-2">
          <Button
            v-for="hid in hidInterfaces"
            :key="hid.interfaceNumber"
            class="mr-1 mb-1"
            :class="hid.interfaceNumber === selectedHid ? 'on' : ''"
            @tap="selectHid(hid.interfaceNumber)"
          >{{ localize('console.interface', String(hid.interfaceNumber)) }}</Button>
        </WrapLayout>

        <WrapLayout>
          <Button class="mr-1 mb-1" @tap="claimHid">{{ localize('console.claim') }}</Button>
          <Button class="mr-1 mb-1" @tap="fetchReportDescriptor">{{ localize('console.reportDescriptor') }}</Button>
          <Button class="mr-1 mb-1" @tap="readInterrupt">{{ localize('console.readInterrupt') }}</Button>
        </WrapLayout>

        <Label
          v-if="reportSummaries.length > 0"
          class="mono muted mt-2"
          textWrap="true"
        >{{ reportSummaries.join('\n') }}</Label>

        <StackLayout class="divider" />

        <GridLayout columns="*, *" rows="auto">
          <StackLayout col="0" class="mr-2">
            <Label class="muted text-xs">{{ localize('console.reportId') }}</Label>
            <TextField v-model="reportId" hint="01" autocapitalizationType="none" />
          </StackLayout>
          <StackLayout col="1">
            <Label class="muted text-xs">{{ localize('console.length') }}</Label>
            <TextField v-model="reportLength" hint="63" keyboardType="number" />
          </StackLayout>
        </GridLayout>

        <Button class="mt-2" @tap="getFeatureReport">{{ localize('console.getFeature') }}</Button>
      </StackLayout>

      <StackLayout class="panel">
        <Label class="section-title">{{ localize('console.log') }}</Label>
        <StackLayout>
          <Label
            v-for="entry in reversedLog"
            :key="entry.at + entry.message"
            class="mono"
            :class="entry.level === 'error' ? 'log-error' : 'muted'"
            textWrap="true"
          >{{ `${time(entry.at)}  ${entry.message}` }}</Label>
        </StackLayout>
        <Button class="mt-2" @tap="clearLog">{{ localize('console.clearLog') }}</Button>
      </StackLayout>
    </StackLayout>
  </ScrollView>
</template>

<script setup lang="ts">
import { localize } from '~/localization';
import { computed, ref } from 'nativescript-vue';

import {
  DS3_HEADER,
  DS3_REPORT_ID,
  DS3_REPORT_LENGTH,
  DS3_UNSAFE_COMMANDS,
  DS3_UNSAFE_RANGE,
  Ds3Command,
} from '~/devices/ds3-protocol';
import { fromHex, hex, toHex } from '~/usb/bytes';
import { describeReport, summariseReportDescriptor } from '~/usb/hid';
import { activeDs3, activeHid, clearLog, logError, logInfo, store } from '~/store/usb-store';

const unsafeRangeLabel = `${hex(DS3_UNSAFE_RANGE.min)}-${hex(DS3_UNSAFE_RANGE.max)}`;
const unsafeNames = Object.values(DS3_UNSAFE_COMMANDS).slice(0, 3).join(', ') + ', ...';

/**
 * Offer the GET commands first: they are the safe ones, and reading state is what
 * you actually want a console for.
 */
const readCommands = Object.entries(Ds3Command)
  .filter(([name]) => name.startsWith('GET_'))
  .map(([name, value]) => ({
    name,
    value: value as number,
    label: name.replace('GET_', '').replace(/_/g, ' ').toLowerCase(),
  }));

const command = ref<number>(Ds3Command.GET_FIRMWARE_VERSION);
const payload = ref('');

const reportId = ref('01');
const reportLength = ref(String(DS3_REPORT_LENGTH));
const reportSummaries = ref<string[]>([]);

const hidInterfaces = computed(() => store.topology.value?.hidInterfaces ?? []);
const selectedHid = ref<number | undefined>(undefined);
const ds3Ready = computed(() => store.connectedDevice.value !== undefined && activeDs3() !== undefined);

const reversedLog = computed(() => [...store.log.value].slice(-40).reverse());

const packetPreview = computed(() => {
  try {
    const bytes = fromHex(payload.value);
    const head = [DS3_HEADER, command.value, ...Array.from(bytes)];
    return `report ${DS3_REPORT_ID}: ${toHex(new Uint8Array(head))} ... (${DS3_REPORT_LENGTH} bytes total)`;
  } catch (error) {
    return `payload error: ${message(error)}`;
  }
});

function parseHexNumber(text: string, label: string): number {
  const cleaned = text.trim().replace(/^0[xX]/, '');
  if (cleaned.length === 0) {
    return 0;
  }
  if (!/^[0-9a-fA-F]{1,4}$/.test(cleaned)) {
    throw new Error(`${label} must be up to 4 hex digits`);
  }
  return parseInt(cleaned, 16);
}

function time(at: number): string {
  return new Date(at).toTimeString().slice(0, 8);
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function sendDs3(readReply: boolean): Promise<void> {
  const ds3 = activeDs3();
  if (!ds3) {
    logError('The DS3 protocol is not connected.');
    return;
  }

  try {
    const bytes = fromHex(payload.value);
    // The payload crosses to the worker as bytes rather than as the fill callback
    // `Ds3Client.send` takes. The client still refuses the OTA range itself, so no
    // check is needed here.
    await ds3.send(command.value, bytes);
    logInfo(`DS3 -> ${hex(command.value)} [${toHex(bytes)}]`);

    if (readReply) {
      const reply = await ds3.receive(command.value);
      logInfo(`DS3 <- ${hex(reply.command)} [${toHex(reply.payload.subarray(0, 16))}]`);
    }
  } catch (error) {
    logError(message(error));
  }
}

function selectHid(interfaceNumber: number): void {
  selectedHid.value = interfaceNumber;
  reportSummaries.value = [];
}

function currentHid() {
  const interfaceNumber = selectedHid.value ?? hidInterfaces.value[0]?.interfaceNumber;
  if (interfaceNumber === undefined) {
    throw new Error('This device has no HID interface');
  }
  const client = activeHid().get(interfaceNumber);
  if (!client) {
    throw new Error(`No HID client for interface ${interfaceNumber}`);
  }
  return { interfaceNumber, client };
}

async function claimHid(): Promise<void> {
  try {
    const { interfaceNumber, client } = currentHid();
    logInfo(
      (await client.claim(true))
        ? `Claimed HID interface ${interfaceNumber}`
        : `Could not claim HID interface ${interfaceNumber}`,
    );
  } catch (error) {
    logError(message(error));
  }
}

async function fetchReportDescriptor(): Promise<void> {
  try {
    const { interfaceNumber, client } = currentHid();
    const declared = hidInterfaces.value.find((hid) => hid.interfaceNumber === interfaceNumber);
    const descriptor = await client.reportDescriptor(declared?.reportDescriptorLength ?? 256);
    logInfo(`HID ${interfaceNumber} report descriptor (${descriptor.length} bytes): ${toHex(descriptor)}`);

    const summaries = summariseReportDescriptor(descriptor).map(describeReport);
    reportSummaries.value = summaries.length > 0 ? summaries : ['No report items could be parsed.'];
  } catch (error) {
    logError(message(error));
  }
}

async function readInterrupt(): Promise<void> {
  try {
    const { interfaceNumber, client } = currentHid();
    const data = await client.readInterrupt(300);
    logInfo(
      data.length > 0
        ? `HID ${interfaceNumber} interrupt IN: [${toHex(data)}]`
        : `HID ${interfaceNumber} interrupt IN: no data within 300 ms`,
    );
  } catch (error) {
    logError(message(error));
  }
}

async function getFeatureReport(): Promise<void> {
  try {
    const { interfaceNumber, client } = currentHid();
    const id = parseHexNumber(reportId.value, 'Report ID');
    const length = Number(reportLength.value) || 0;
    if (length <= 0 || length > 1024) {
      throw new Error('Report length must be between 1 and 1024');
    }
    const report = await client.getReport('feature', id, length);
    logInfo(`HID ${interfaceNumber} feature ${hex(id)} -> [${toHex(report)}]`);
  } catch (error) {
    logError(message(error));
  }
}
</script>
