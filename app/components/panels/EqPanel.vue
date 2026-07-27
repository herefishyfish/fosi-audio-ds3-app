<template>
  <ScrollView>
    <StackLayout class="p-3">
      <StackLayout v-if="!available" class="panel">
        <Label class="section-title">{{ localize('eq.unavailable') }}</Label>
        <Label
          class="text-sm muted"
          textWrap="true"
        >{{ localize('eq.unavailableHelp') }}</Label>
      </StackLayout>

      <template v-else>
        <!-- Upsampling bypasses the EQ on this hardware, so the curve below will
             not be what you hear until it is turned off. -->
        <StackLayout v-if="upsampleActive" class="panel">
          <Label class="section-title chip-warn">{{ localize('eq.bypassed') }}</Label>
          <Label
            class="text-sm muted"
            textWrap="true"
          >{{ localize('eq.bypassedHelp') }}</Label>
          <!--
            Fixable from here rather than only from the Control tab: this is the
            screen where the problem is visible, and the Control tab hides the
            upsample switch in UAC 1.0.
          -->
          <Button
            class="ghost mt-2"
            :isEnabled="!reloading"
            @tap="disableUpsample"
          >{{ localize('eq.turnUpsamplingOff') }}</Button>
        </StackLayout>

        <EqPresetControls
          :name="currentPresetName"
          :editable="editable"
          :reloading="reloading"
          @choose="choosePreset"
          @reset="resetBands"
        />

        <EqResponseChart
          :points="displayCurve"
          :active="eqActive"
          :summary="curveSummary"
        />

        <EqPreGainControl
          :value="preGain"
          :minimum="DS3_PRE_GAIN_MIN"
          :editable="editable"
          :reloading="reloading"
          @change="onPreGain"
        />

        <!-- Bands -->
        <StackLayout>
          <Label class="section-title px-1">{{ localize('eq.bandCount', String(bands.length)) }}</Label>
          <EqBandCard
            v-for="(band, index) in bands"
            :key="band.bandIndex"
            :band="band"
            :index="index"
            :filterTypeLabel="filterTypeName(band.filterType)"
            :editable="editable"
            :reloading="reloading"
            :initiallyExpanded="index === 0"
            @choose-filter-type="chooseFilterType(index)"
            @gain="onGain(index, $event)"
            @frequency="onFreq(index, $event)"
            @q="onQ(index, $event)"
          />
        </StackLayout>
      </template>
    </StackLayout>
  </ScrollView>
</template>

<script setup lang="ts">
import { action } from '@nativescript/core';
import { localize } from '~/localization';
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'nativescript-vue';

import EqBandCard from '../eq/EqBandCard.vue';
import EqPreGainControl from '../eq/EqPreGainControl.vue';
import EqPresetControls from '../eq/EqPresetControls.vue';
import EqResponseChart from '../eq/EqResponseChart.vue';
import { useEqBandEdits } from '~/composables/useEqBandEdits';
import { useEqCurve } from '~/composables/useEqCurve';
import {
  DS3_FILTER_TYPES,
  DS3_PRE_GAIN_MIN,
  eqBandCountForMode,
  type Ds3EqBand,
} from '~/devices/ds3-protocol';
import { curvePeak } from '~/devices/eq-curve';
import { EQ_PRESET_NAMES } from '~/devices/fosi-ds3';
import { activeDs3, logError, logInfo, store, syncEqMode, writeSetting } from '~/store/usb-store';

type Band = Ds3EqBand & { q?: number };

/**
 * `shallowRef`, not `ref`: every edit replaces the whole array anyway, so deep
 * reactivity buys nothing and costs a proxy hop on each of the ~3000 band-property
 * reads the curve does per recompute.
 */
const bands = shallowRef<Band[]>([]);

const modeIndex = ref(0);
const preGain = ref(0);
/**
 * A device operation is in flight. Serialises access; not a UI state.
 *
 * Deliberately *not* what the controls disable on. Every queued band write flips
 * this for as long as the worker takes to answer, so binding `isEnabled` to it
 * made the whole band list flicker disabled and back on each commit while editing.
 */
const busy = ref(false);

/**
 * The curve is being replaced wholesale - a reload, preset switch or reset.
 *
 * This is the one that belongs in the UI: the values underneath are about to
 * change, so editing them is pointless. Ordinary edits leave it alone, and stay
 * live because they are optimistic and queued rather than write-through.
 */
const reloading = ref(false);
const presetCount = ref(0);
const predefinedCount = ref(0);

const available = computed(() => activeDs3() !== undefined);

/** Only offer the presets the firmware reports. */
const presets = computed(() => {
  const total = presetCount.value;
  return Array.from({ length: total }, (_, index) => ({
    label: translatedName('presets', EQ_PRESET_NAMES[index]) ?? localize('eq.numberedPreset', String(index)),
    value: index,
  }));
});
const currentPresetName = computed(
  () => presets.value.find((preset) => preset.value === modeIndex.value)?.label ?? localize('eq.numberedPreset', String(modeIndex.value)),
);
const editable = computed(
  () => presetCount.value > 0 && modeIndex.value >= predefinedCount.value,
);

/** Firmware version, read once per connection - it decides the band count. */
const firmwareVersion = ref<string | undefined>(undefined);

/**
 * Upsampling bypasses the parametric EQ on this hardware, so the curve is
 * inactive while it is on. Read from the shared Control-tab setting rather than
 * polling the device, so toggling it there updates this immediately.
 *
 * Not something Fosi's bundle encodes - their EQ component takes `upsampleEnable`
 * only to draw its own switch. This is from observed device behaviour, hence a
 * notice rather than disabling the controls.
 */
const upsampleActive = computed(() => {
  const upsample = store.settings.get('ds3.upsample');
  return Boolean(upsample && !upsample.error && upsample.value === true);
});

/**
 * Bands the selected preset actually has.
 *
 * Factory presets have 8; custom presets have 32 on firmware 1.4.15 or newer.
 * Reading a fixed 8 left the remaining 24 bands of a custom preset invisible but
 * still audible, so the curve on screen did not match what the DAC was doing.
 */
const bandCount = computed(() =>
  eqBandCountForMode(modeIndex.value, predefinedCount.value, firmwareVersion.value),
);

const {
  curve,
  displayCurve,
  requestAnimation: requestCurveAnimation,
  dispose: disposeCurve,
} = useEqCurve(bands, preGain);
const {
  commitBand,
  setGain: onGain,
  setFrequency: onFreq,
  setQ: onQ,
  setPreGain: onPreGain,
  dispose: disposeEdits,
} = useEqBandEdits({
  bands,
  preGain,
  modeIndex,
  busy,
  runDevice: withDevice,
});

/**
 * Whether the curve on screen is the one being heard.
 *
 * The global EQ switch and upsampling both take the whole EQ out of the signal
 * path, so the curve is still worth showing - it is what these settings mean - but
 * drawing it in the accent would claim it is doing something it is not.
 */
const eqActive = computed(() => store.eqEnabled.value && !upsampleActive.value);

const curveSummary = computed(() => {
  const peak = curvePeak(curve.value);
  if (!peak) {
    return '';
  }
  return localize(
    'eq.peak',
    `${peak.y >= 0 ? '+' : ''}${peak.y.toFixed(1)}`,
    String(Math.round(peak.x)),
  );
});

function filterTypeName(type: number): string {
  return translatedName('filters', DS3_FILTER_TYPES[type]) ?? localize('eq.type', String(type));
}

function translatedName(category: 'presets' | 'filters', name: string | undefined): string | undefined {
  if (!name) {
    return undefined;
  }
  const key = `${category}.${name}`;
  const translated = localize(key);
  return translated === key ? name : translated;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Run a protocol operation with the panel locked.
 *
 * `busy` is what keeps concurrent operations off a device that answers one
 * command at a time. It matters more now than it did: the work happens on the USB
 * worker, so a second tap during a 32-band read would otherwise interleave with
 * it rather than being blocked by a frozen UI thread.
 */
async function withDevice(
  label: string,
  action: (ds3: NonNullable<ReturnType<typeof activeDs3>>) => Promise<void>,
  options: { replacesCurve?: boolean } = {},
): Promise<void> {
  const ds3 = activeDs3();
  if (!ds3 || busy.value) {
    return;
  }

  busy.value = true;
  if (options.replacesCurve) {
    reloading.value = true;
  }
  try {
    await action(ds3);
  } catch (error) {
    logError(`${label} failed: ${message(error)}`);
  } finally {
    busy.value = false;
    if (options.replacesCurve) {
      reloading.value = false;
    }
  }
}

/**
 * Clear the one thing that stops the curve above being what you hear.
 *
 * Goes through the store's setting rather than the protocol directly, so the
 * Control tab's switch and the confirmation read follow along.
 */
async function disableUpsample(): Promise<void> {
  await writeSetting('ds3.upsample', false);
}

async function reload(): Promise<void> {
  requestCurveAnimation();
  await withDevice('Reading EQ', async (ds3) => {
    const eq = await ds3.getEqEnable();
    modeIndex.value = eq.mode;

    const count = await ds3.getEqModeCount();
    presetCount.value = count.total;
    predefinedCount.value = count.predefined;

    // Needed before the band read: it decides how many bands this preset has.
    firmwareVersion.value = await ds3.getFirmwareVersion();

    const mode = await ds3.getEqMode();
    preGain.value = mode.gain;

    bands.value = await ds3.getEqBands(
      eq.mode,
      eqBandCountForMode(eq.mode, count.predefined, firmwareVersion.value),
    );
    syncEqMode(eq.mode);
    logInfo(`Read ${bands.value.length} EQ bands for mode ${eq.mode} (${mode.name || 'unnamed'})`);
  }, { replacesCurve: true });
}

async function selectPreset(value: number): Promise<void> {
  // Update the selection before USB work so the menu never needs a second tap.
  modeIndex.value = value;
  syncEqMode(value);

  // Held across the whole sequence rather than per call: letting the controls come
  // back to life for the 200 ms between the write and the read is exactly the
  // flicker this flag exists to stop.
  reloading.value = true;
  try {
    await withDevice('Selecting EQ preset', (ds3) => ds3.setEqMode(value).then(() => undefined));

    // The DS3 needs a moment after a mode change before its getters report the new
    // preset; reading immediately returns the old curve.
    await new Promise((resolve) => setTimeout(resolve, 200));

    // Armed before the read, so it is consumed by the curve this read produces.
    requestCurveAnimation();
    await withDevice('Reading selected EQ preset', async (ds3) => {
      preGain.value = (await ds3.getEqMode(value)).gain;
      bands.value = await ds3.getEqBands(value, bandCount.value);
    });
  } finally {
    reloading.value = false;
  }
}

async function choosePreset(): Promise<void> {
  const labels = presets.value.map((preset) => preset.label);
  const selected = await action({
    title: localize('eq.presetDialog'),
    cancelButtonText: localize('common.cancel'),
    actions: labels,
  });
  const preset = presets.value[labels.indexOf(selected)];
  if (preset && preset.value !== modeIndex.value) {
    await selectPreset(preset.value);
  }
}

/**
 * Flatten the current mode: default centre frequencies, everything else neutral.
 *
 * Uses the explicit per-band write rather than the firmware's RESET_EQ_PARAMS,
 * matching the control centre. The firmware reset restores that preset's factory
 * curve, which is not what "reset" means here - we want the default frequency
 * layout at 0 dB.
 */
async function resetBands(): Promise<void> {
  requestCurveAnimation();
  await withDevice('Resetting EQ bands', async (ds3) => {
    await ds3.resetEqBandsToDefaults(modeIndex.value, bandCount.value);
    bands.value = await ds3.getEqBands(modeIndex.value, bandCount.value);
  }, { replacesCurve: true });
}

async function chooseFilterType(index: number): Promise<void> {
  const current = bands.value[index];
  if (!current) {
    return;
  }
  const selected = await action({
    title: localize('eq.bandFilter', String(index + 1)),
    cancelButtonText: localize('common.cancel'),
    actions: DS3_FILTER_TYPES.map((type) => translatedName('filters', type) ?? type),
  });
  const filterType = DS3_FILTER_TYPES.findIndex(
    (type) => (translatedName('filters', type) ?? type) === selected,
  );
  if (filterType >= 0 && filterType !== current.filterType) {
    commitBand(index, { filterType });
  }
}

onMounted(() => {
  if (store.connectedDevice.value) {
    void reload();
  }
});

onUnmounted(() => {
  disposeEdits();
  disposeCurve();
});

watch(
  () => store.connectedDevice.value?.key,
  (key) => {
    if (key) {
      void reload();
    }
  },
);
</script>
