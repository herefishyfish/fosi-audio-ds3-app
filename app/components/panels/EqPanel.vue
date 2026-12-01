<template>
  <ScrollView @loaded="onPanelLoaded" @unloaded="onPanelUnloaded">
    <StackLayout class="p-3">
      <StackLayout v-if="!available" class="panel">
        <Label class="section-title" :text="localize('eq.unavailable')" />
        <Label
          class="text-sm muted"
          textWrap="true"
          :text="localize('eq.unavailableHelp')"
        />
      </StackLayout>

      <StackLayout v-else>
        <!-- Upsampling bypasses the EQ on this hardware, so the curve below will
             not be what you hear until it is turned off. -->
        <StackLayout v-if="upsampleActive" class="panel">
          <Label class="section-title chip-warn" :text="localize('eq.bypassed')" />
          <Label
            class="text-sm muted"
            textWrap="true"
            :text="localize('eq.bypassedHelp')"
          />
          <Button
            class="ghost mt-2"
            :isEnabled="!reloading"
            :text="localize('eq.turnUpsamplingOff')"
            @tap="disableUpsample"
          />
        </StackLayout>

        <EqPresetControls
          :name="currentPresetName"
          :editable="editable"
          :reloading="reloading"
          :chooseHandler="handleChoosePreset"
          :resetHandler="handleResetBands"
        />

        <EqResponseChart
          :points="displayCurve"
          :active="eqActive"
          :summary="curveSummary"
        />

        <EqPreGainControl
          :value="preGain"
          :minimum="preGainMin"
          :editable="editable"
          :reloading="reloading"
          :changeHandler="onPreGain"
        />

        <!-- Bands -->
        <StackLayout>
          <Label class="section-title px-1" :text="localize('eq.bandCount', String(bands.length))" />
          <EqBandCard
            v-for="index in bandIndices"
            :key="index"
            :band="bandAt(index)"
            :index="index"
            :filterTypeLabel="filterTypeName(bandAt(index).filterType)"
            :editable="editable"
            :reloading="reloading"
            :initiallyExpanded="index === 0"
            :chooseFilterTypeHandler="handleChooseFilterType"
            :gainHandler="onGain"
            :frequencyHandler="onFreq"
            :qHandler="onQ"
          />
        </StackLayout>
      </StackLayout>
    </StackLayout>
  </ScrollView>
</template>

<script lang="ts">
import { action } from '@nativescript/core';
import { computed, defineComponent, ref } from 'nativescript-vue';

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
  type Ds3ControllerAsync,
  type Ds3EqBand,
  type EqBand,
} from '~/devices/ds3-protocol';
import { curvePeak } from '~/devices/eq-curve';
import { EQ_PRESET_NAMES } from '~/devices/fosi-ds3';
import { localize } from '~/localization';
import {
  activeDs3,
  logError,
  logInfo,
  selectEqPreset,
  store,
  syncEqMode,
  writeSetting,
} from '~/store/usb-store';

export default defineComponent({
  components: {
    EqBandCard,
    EqPreGainControl,
    EqPresetControls,
    EqResponseChart,
  },
  setup() {
    const bands = ref<EqBand[]>([]);
    const modeIndex = ref(0);
    const preGain = ref(0);
    const busy = ref(false);
    const reloading = ref(false);
    const presetCount = ref(0);
    const predefinedCount = ref(0);
    const firmwareVersion = ref<string | undefined>(undefined);
    const preGainMin = DS3_PRE_GAIN_MIN;

    const available = computed(() => activeDs3() !== undefined);
    const connectedKey = computed(() => store.connectedDevice.value?.key);

    function translatedName(category: 'presets' | 'filters', name: string | undefined): string | undefined {
      if (!name) {
        return undefined;
      }
      const key = `${category}.${name}`;
      const translated = localize(key);
      return translated === key ? name : translated;
    }

    function filterTypeName(type: number): string {
      return translatedName('filters', DS3_FILTER_TYPES[type]) ?? localize('eq.type', String(type));
    }

    function message(error: unknown): string {
      return error instanceof Error ? error.message : String(error);
    }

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
    const upsampleActive = computed(() => {
      const upsample = store.settings.value['ds3.upsample'];
      return Boolean(upsample && !upsample.error && upsample.value === true);
    });
    const bandCount = computed(() =>
      eqBandCountForMode(modeIndex.value, predefinedCount.value, firmwareVersion.value),
    );
    const eqActive = computed(() => store.eqEnabled.value && !upsampleActive.value);

    const eqCurve = useEqCurve(bands, preGain);
    const displayCurve = computed(() => eqCurve.displayCurve.value);
    const curveSummary = computed(() => {
      const peak = curvePeak(eqCurve.curve.value);
      if (!peak) {
        return '';
      }
      return localize(
        'eq.peak',
        `${peak.y >= 0 ? '+' : ''}${peak.y.toFixed(1)}`,
        String(Math.round(peak.x)),
      );
    });

    async function withDevice(
      label: string,
      task: (ds3: Ds3ControllerAsync) => Promise<void>,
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
        await task(ds3);
      } catch (error) {
        logError(`${label} failed: ${message(error)}`);
      } finally {
        busy.value = false;
        if (options.replacesCurve) {
          reloading.value = false;
        }
      }
    }

    const eqEdits = useEqBandEdits({
      bands,
      preGain,
      modeIndex,
      busy,
      runDevice: withDevice,
      onChange: () => eqCurve.sync(),
    });

    function onGain(index: number | undefined, value: number): void {
      if (index !== undefined) {
        eqEdits.setGain(index, value);
      }
    }

    function onFreq(index: number | undefined, value: string): void {
      if (index !== undefined) {
        eqEdits.setFrequency(index, value);
      }
    }

    function onQ(index: number | undefined, value: string): void {
      if (index !== undefined) {
        eqEdits.setQ(index, value);
      }
    }

    function onPreGain(value: number): void {
      eqEdits.setPreGain(value);
    }

    function handleChoosePreset(): void {
      void choosePreset();
    }

    function handleResetBands(): void {
      void resetBands();
    }

    function handleChooseFilterType(index: number | undefined): void {
      if (index !== undefined) {
        void chooseFilterType(index);
      }
    }

    async function disableUpsample(): Promise<void> {
      await writeSetting('ds3.upsample', false);
    }

    function cloneBand(band: Ds3EqBand): EqBand {
      return {
        bandIndex: band.bandIndex,
        filterType: band.filterType,
        centerFreq: band.centerFreq,
        bandwidth: band.bandwidth,
        gain: band.gain,
        q: band.q,
      };
    }

    async function reload(): Promise<void> {
      eqCurve.requestAnimation();
      await withDevice('Reading EQ', async (ds3) => {
        const eq = await ds3.getEqEnable();
        modeIndex.value = eq.mode;

        const count = await ds3.getEqModeCount();
        presetCount.value = count.total;
        predefinedCount.value = count.predefined;

        firmwareVersion.value = await ds3.getFirmwareVersion();

        const mode = await ds3.getEqMode(eq.mode);
        preGain.value = mode.gain;

        const loadedBands = await ds3.getEqBands(
          eq.mode,
          eqBandCountForMode(eq.mode, count.predefined, firmwareVersion.value),
        );
        bands.value = loadedBands.map(cloneBand);
        eqCurve.sync();
        syncEqMode(eq.mode);
        logInfo(`Read ${bands.value.length} EQ bands for mode ${eq.mode} (${mode.name || 'unnamed'})`);
      }, { replacesCurve: true });
    }

    async function selectPreset(value: number): Promise<void> {
      modeIndex.value = value;
      syncEqMode(value);

      reloading.value = true;
      try {
        await withDevice('Selecting EQ preset', async () => {
          const selected = await selectEqPreset(value, bandCount.value);
          eqCurve.requestAnimation();
          preGain.value = selected.mode.gain;
          bands.value = selected.bands.map(cloneBand);
          eqCurve.sync();
        });
      } finally {
        reloading.value = false;
      }
    }

    async function choosePreset(): Promise<void> {
      const labels = presets.value.map((preset) => preset.label ?? '');
      const selected = await action({
        title: localize('eq.presetDialog'),
        cancelButtonText: localize('common.cancel'),
        actions: labels,
      });
      const preset = presets.value[labels.indexOf(selected)];
      const nextValue = preset?.value;
      if (nextValue !== undefined && nextValue !== modeIndex.value) {
        await selectPreset(nextValue);
      }
    }

    async function resetBands(): Promise<void> {
      eqEdits.discardPending();
      eqCurve.requestAnimation();
      await withDevice('Resetting EQ bands', async (ds3) => {
        await ds3.resetEqBands(modeIndex.value);
        preGain.value = (await ds3.getEqMode(modeIndex.value)).gain;
        const resetLoaded = await ds3.getEqBands(modeIndex.value, bandCount.value);
        bands.value = resetLoaded.map(cloneBand);
        eqCurve.sync();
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
        eqEdits.commitBand(index, { filterType });
      }
    }

    const bandIndices = computed(() => bands.value.map((_, index) => index));

    function bandAt(index: number): EqBand {
      return bands.value[index]!;
    }

    function onPanelLoaded(): void {
      if (store.connectedDevice.value) {
        void reload();
      }
    }

    function onPanelUnloaded(): void {
      eqEdits.dispose();
      eqCurve.dispose();
    }

    return {
      localize,
      bands,
      bandIndices,
      bandAt,
      preGain,
      preGainMin,
      reloading,
      available,
      connectedKey,
      currentPresetName,
      editable,
      upsampleActive,
      eqActive,
      displayCurve,
      curveSummary,
      filterTypeName,
      onGain,
      onFreq,
      onQ,
      onPreGain,
      disableUpsample,
      reload,
      handleChoosePreset,
      handleResetBands,
      handleChooseFilterType,
      onPanelLoaded,
      onPanelUnloaded,
    };
  },
  watch: {
    connectedKey(key: string | undefined): void {
      if (key) {
        void this.reload();
      }
    },
  },
});
</script>
