<template>
  <ScrollView>
    <StackLayout class="p-3">
      <StackLayout v-if="!available" class="panel">
        <Label class="section-title" text="EQ unavailable" />
        <Label
          class="text-sm muted"
          text="The DS3 protocol is not connected, so its EQ cannot be read."
          textWrap="true"
        />
      </StackLayout>

      <template v-else>
        <!-- Preset row -->
        <StackLayout class="panel">
          <Label class="section-title" text="Preset" />
          <Button
            class="choice-button"
            :text="currentPresetName"
            :isEnabled="!busy"
            @tap="choosePreset"
          />
          <Button
            v-if="editable"
            class="ghost mt-2"
            text="Reset custom bands"
            :isEnabled="!busy"
            @tap="resetBands"
          />
        </StackLayout>

        <!-- Response curve -->
        <StackLayout class="panel">
          <Label class="section-title" text="EQ bands" />
          <LineChart
            ref="chart"
            height="260"
            :data="chartData"
            :xAxis="xAxis"
            :yAxis="yAxis"
            :legend="legend"
            :chartDescription="chartDescription"
            :touchEnabled="false"
            :dragEnabled="false"
            :scaleEnabled="false"
            backgroundColor="transparent"
          />
          <GridLayout :columns="tickColumns" rows="auto" class="mt-1">
            <Label
              v-for="(tick, index) in FREQ_TICKS"
              :key="tick"
              :col="index"
              class="mono muted"
              :text="tick"
              :textAlignment="index === 0 ? 'left' : index === FREQ_TICKS.length - 1 ? 'right' : 'center'"
            />
          </GridLayout>
          <Label class="mono muted mt-1" :text="curveSummary" textWrap="true" />
        </StackLayout>

        <!-- Pre-gain -->
        <StackLayout class="panel">
          <GridLayout columns="auto, *, auto" rows="auto">
            <Label col="0" class="section-title" text="Pre gain" verticalAlignment="center" />
            <Slider
              col="1"
              class="mx-3"
              :value="preGainSlider"
              :minValue="DS3_PRE_GAIN_MIN"
              maxValue="0"
              :isEnabled="editable && !busy"
              @valueChange="onPreGain"
            />
            <Label col="2" class="mono" :text="`${preGain} dB`" verticalAlignment="center" />
          </GridLayout>
        </StackLayout>

        <!-- Bands -->
        <StackLayout>
          <Label class="section-title px-1" :text="`${bands.length} bands`" />
          <StackLayout v-for="(band, index) in bands" :key="band.bandIndex" class="panel band-panel">
            <GridLayout columns="auto, *, auto" rows="auto" @tap="toggleBand(index)">
              <Label col="0" class="mono accent" :text="`${band.bandIndex + 1}`" verticalAlignment="center" />
              <Label
                col="1"
                class="ml-2"
                :text="filterTypeName(band.filterType)"
                verticalAlignment="center"
              />
              <Label
                col="2"
                class="mono"
                :text="`${Math.round(band.centerFreq)} Hz  ${expandedBands.has(index) ? '-' : '+'}`"
                verticalAlignment="center"
              />
            </GridLayout>

            <StackLayout v-if="expandedBands.has(index)" class="mt-2">
              <Button
                class="choice-button"
                :text="filterTypeName(band.filterType)"
                :isEnabled="editable && !busy"
                @tap="chooseFilterType(index)"
              />

              <!-- Gain -->
              <GridLayout columns="auto, *, auto" rows="auto" class="mt-2">
              <Label col="0" class="mono muted" text="GAIN" verticalAlignment="center" />
              <Slider
                col="1"
                class="mx-2"
                :value="clampGain(band.gain)"
                minValue="-30"
                maxValue="30"
                :isEnabled="editable && !busy"
                @valueChange="(e: any) => onGain(index, e.value)"
              />
              <Label
                col="2"
                class="mono"
                :text="`${band.gain > 0 ? '+' : ''}${band.gain.toFixed(1)} dB`"
                verticalAlignment="center"
              />
              </GridLayout>

              <!-- Frequency and Q, committed on edit -->
              <GridLayout columns="auto, *, auto, *" rows="auto" class="mt-1">
              <Label col="0" class="mono muted" text="FRQ" verticalAlignment="center" />
              <TextField
                col="1"
                class="mx-2"
                keyboardType="number"
                :text="String(Math.round(band.centerFreq))"
                :isEnabled="editable && !busy"
                @textChange="(e: any) => onFreq(index, e.value)"
              />
              <Label col="2" class="mono muted" text="Q" verticalAlignment="center" />
              <TextField
                col="3"
                class="ml-2"
                keyboardType="number"
                :text="String(band.q ?? 0.71)"
                :isEnabled="editable && !busy"
                @textChange="(e: any) => onQ(index, e.value)"
              />
              </GridLayout>
            </StackLayout>
          </StackLayout>
        </StackLayout>
      </template>
    </StackLayout>
  </ScrollView>
</template>

<script setup lang="ts">
import { action } from '@nativescript/core';
import type { LineChart } from '@nstudio/ncharts';
import { computed, nextTick, onMounted, ref, watch } from 'nativescript-vue';

import { DS3_FILTER_TYPES, DS3_PRE_GAIN_MIN, type Ds3EqBand } from '~/devices/ds3-protocol';
import { computeEqCurve } from '~/devices/eq-curve';
import { EQ_PRESET_NAMES } from '~/devices/fosi-ds3';
import { activeDs3, logError, logInfo, store, syncEqMode } from '~/store/usb-store';

type Band = Ds3EqBand & { q?: number };

const bands = ref<Band[]>([]);
const modeIndex = ref(0);
const preGain = ref(0);
const busy = ref(false);
const presetCount = ref(0);
const predefinedCount = ref(0);
const expandedBands = ref(new Set<number>([0]));
const chart = ref<LineChart>();

const available = computed(() => activeDs3() !== undefined);

/** Only offer the presets the firmware reports. */
const presets = computed(() => {
  const total = presetCount.value;
  return Array.from({ length: total }, (_, index) => ({
    label: EQ_PRESET_NAMES[index] ?? `Preset ${index}`,
    value: index,
  }));
});
const currentPresetName = computed(
  () => presets.value.find((preset) => preset.value === modeIndex.value)?.label ?? `Preset ${modeIndex.value}`,
);
const editable = computed(
  () => presetCount.value > 0 && modeIndex.value >= predefinedCount.value,
);

const curve = computed(() => computeEqCurve(bands.value, preGain.value));
const curveSignature = computed(() =>
  curve.value.map((point) => `${point.x}:${point.y}`).join('|'),
);

const chartData = computed(() => ({
  dataSets: [
    {
      label: 'Response',
      // x is the point index, not the frequency: MPAndroidChart has no log scale,
      // so the points are log-spaced by index and the axis labels come from
      // `freqLabels` below. Plotting raw Hz would squash the bass into the corner.
      values: curve.value.map((point, index) => ({ x: index, y: point.y })),
      config: {
        color: '#FF4D00',
        lineWidth: 2,
        drawCircles: false,
        drawValues: false,
        drawFilled: true,
        fillColor: '#FF4D00',
        fillAlpha: 60,
        mode: 'cubicBezier',
      },
    },
  ],
}));

// Log-ish axis: MPAndroidChart has no log scale, so labels are formatted from the
// value itself and the points are already log-spaced by index.
/**
 * Axis ticks for the frequency scale.
 *
 * The curve is uniformly spaced in log frequency, so evenly spaced labels are
 * geometrically spaced frequencies - which is why these are 20, 60, 200, ... and
 * not round decades. Rendered as our own row of Labels because ncharts cannot
 * marshal a string[] into its Java axis formatter, and its built-in formatters
 * would print the point index instead of a frequency.
 */
const FREQ_TICKS = ['20', '60', '200', '600', '2k', '6k', '20k'];

const xAxis = computed(() => ({
  position: 'bottom',
  drawGridLines: true,
  // Our own tick row below the chart supplies the frequency labels.
  drawLabels: false,
  gridColor: '#818181',
  textColor: '#808080',
  axisLineColor: '#818181',
}));

const yAxis = computed(() => ({
  left: {
    axisMinimum: -30,
    axisMaximum: 30,
    drawGridLines: true,
    gridColor: '#818181',
    textColor: '#808080',
    axisLineColor: '#818181',
  },
  right: { enabled: false },
}));

const legend = { enabled: false };
const tickColumns = FREQ_TICKS.map(() => '*').join(', ');
const chartDescription = { enabled: false, text: '' };

// A bound animation config is replayed whenever NativeScript reapplies any chart
// property. Invoke it once after genuinely new curve data reaches the native view.
watch(curveSignature, async () => {
  await nextTick();
  chart.value?.animate({ durationY: 140 });
});

// Pre-gain is attenuation only on this device.
const preGainSlider = computed(() => Math.max(DS3_PRE_GAIN_MIN, Math.min(0, preGain.value)));

const curveSummary = computed(() => {
  const points = curve.value;
  if (points.length === 0) {
    return '';
  }
  const peak = points.reduce((best, point) => (Math.abs(point.y) > Math.abs(best.y) ? point : best));
  return `peak ${peak.y >= 0 ? '+' : ''}${peak.y.toFixed(1)} dB at ${Math.round(peak.x)} Hz`;
});

function filterTypeName(type: number): string {
  return DS3_FILTER_TYPES[type] ?? `Type ${type}`;
}

function clampGain(gain: number): number {
  return Math.max(-30, Math.min(30, gain));
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Run a protocol operation with the panel locked, then refresh from the device. */
function withDevice(label: string, action: (ds3: NonNullable<ReturnType<typeof activeDs3>>) => void): void {
  const ds3 = activeDs3();
  if (!ds3 || busy.value) {
    return;
  }

  busy.value = true;
  try {
    action(ds3);
  } catch (error) {
    logError(`${label} failed: ${message(error)}`);
  } finally {
    busy.value = false;
  }
}

function reload(): void {
  withDevice('Reading EQ', (ds3) => {
    const eq = ds3.getEqEnable();
    modeIndex.value = eq.mode;

    const count = ds3.getEqModeCount();
    presetCount.value = count.total;
    predefinedCount.value = count.predefined;

    const mode = ds3.getEqMode();
    preGain.value = mode.gain;

    bands.value = ds3.getEqBands(eq.mode);
    syncEqMode(eq.mode);
    logInfo(`Read ${bands.value.length} EQ bands for mode ${eq.mode} (${mode.name || 'unnamed'})`);
  });
}

function selectPreset(value: number): void {
  // Update the selection before USB work so the menu never needs a second tap.
  modeIndex.value = value;
  syncEqMode(value);
  withDevice('Selecting EQ preset', (ds3) => {
    ds3.setEqMode(value);
  });
  setTimeout(() => {
    withDevice('Reading selected EQ preset', (ds3) => {
      preGain.value = ds3.getEqMode(value).gain;
      bands.value = ds3.getEqBands(value);
    });
  }, 200);
}

async function choosePreset(): Promise<void> {
  const labels = presets.value.map((preset) => preset.label);
  const selected = await action({
    title: 'EQ preset',
    cancelButtonText: 'Cancel',
    actions: labels,
  });
  const preset = presets.value[labels.indexOf(selected)];
  if (preset && preset.value !== modeIndex.value) {
    selectPreset(preset.value);
  }
}

function resetBands(): void {
  withDevice('Resetting EQ bands', (ds3) => {
    ds3.resetEqBands(modeIndex.value);
    bands.value = ds3.getEqBands(modeIndex.value);
  });
}

/**
 * Write one band and store what the device echoed back. Coalesced, because
 * slider drags and keystrokes both fire continuously.
 */
let commitTimer: ReturnType<typeof setTimeout> | undefined;
const pendingBands = new Map<number, Band>();

function commitBand(index: number, changes: Partial<Band>): void {
  const current = bands.value[index];
  if (!current) {
    return;
  }

  const merged: Band = { ...current, ...changes };
  // Show the change immediately; the device confirms it a moment later.
  bands.value = bands.value.map((band, i) => (i === index ? merged : band));
  pendingBands.set(index, merged);

  if (commitTimer) {
    clearTimeout(commitTimer);
  }
  commitTimer = setTimeout(() => {
    commitTimer = undefined;
    const queued = Array.from(pendingBands.entries());
    pendingBands.clear();

    withDevice('Writing EQ band', (ds3) => {
      for (const [bandIndex, band] of queued) {
        const echoed = ds3.setEqBand(modeIndex.value, {
          bandIndex: band.bandIndex,
          filterType: band.filterType,
          centerFreq: band.centerFreq,
          q: band.q ?? 0.71,
          bandwidth: band.bandwidth,
          gain: band.gain,
        });
        bands.value = bands.value.map((existing, i) => (i === bandIndex ? echoed : existing));
      }
    });
  }, 160);
}

function onGain(index: number, value: number): void {
  const rounded = Math.round(value * 10) / 10;
  if (bands.value[index]?.gain !== rounded) {
    commitBand(index, { gain: rounded });
  }
}

function onFreq(index: number, value: string): void {
  const frequency = Number(value);
  if (Number.isFinite(frequency) && frequency >= 20 && frequency <= 20000) {
    commitBand(index, { centerFreq: frequency });
  }
}

function onQ(index: number, value: string): void {
  const q = Number(value);
  if (Number.isFinite(q) && q > 0 && q <= 20) {
    commitBand(index, { q });
  }
}

async function chooseFilterType(index: number): Promise<void> {
  const current = bands.value[index];
  if (!current) {
    return;
  }
  const selected = await action({
    title: `Band ${index + 1} filter`,
    cancelButtonText: 'Cancel',
    actions: [...DS3_FILTER_TYPES],
  });
  const filterType = DS3_FILTER_TYPES.findIndex((label) => label === selected);
  if (filterType >= 0 && filterType !== current.filterType) {
    commitBand(index, { filterType });
  }
}

function toggleBand(index: number): void {
  const next = new Set(expandedBands.value);
  if (next.has(index)) {
    next.delete(index);
  } else {
    next.add(index);
  }
  expandedBands.value = next;
}

function onPreGain(event: { value: number }): void {
  const gain = Math.max(DS3_PRE_GAIN_MIN, Math.min(0, Math.round(event.value)));
  if (gain === preGain.value) {
    return;
  }
  preGain.value = gain;

  withDevice('Writing pre gain', (ds3) => {
    ds3.setModeGainAndName(modeIndex.value, gain, EQ_PRESET_NAMES[modeIndex.value] ?? '');
  });
}

onMounted(() => {
  if (store.connectedDevice.value) {
    reload();
  }
});

watch(
  () => store.connectedDevice.value?.key,
  (key) => {
    if (key) {
      reload();
    }
  },
);
</script>
