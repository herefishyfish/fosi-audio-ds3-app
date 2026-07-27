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

        <!-- Preset row -->
        <StackLayout class="panel">
          <Label class="section-title">{{ localize('eq.preset') }}</Label>
          <Button
            class="choice-button"
            :isEnabled="!reloading"
            @tap="choosePreset"
          >{{ currentPresetName }}</Button>
          <Button
            v-if="editable"
            class="ghost mt-2"
            :isEnabled="!reloading"
            @tap="resetBands"
          >{{ localize('eq.resetBands') }}</Button>
        </StackLayout>

        <!-- Response curve -->
        <StackLayout class="panel">
          <Label class="section-title">{{ localize('eq.bands') }}</Label>
          <LineChart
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
              :textAlignment="index === 0 ? 'left' : index === FREQ_TICKS.length - 1 ? 'right' : 'center'"
            >{{ tick }}</Label>
          </GridLayout>
          <Label class="mono muted mt-1" textWrap="true">{{ curveSummary }}</Label>
        </StackLayout>

        <!-- Pre-gain -->
        <StackLayout class="panel">
          <GridLayout columns="auto, *, auto" rows="auto">
            <Label col="0" class="section-title" verticalAlignment="center">{{ localize('eq.preGain') }}</Label>
            <Slider
              col="1"
              class="mx-3"
              :value="preGainSlider"
              :minValue="DS3_PRE_GAIN_MIN"
              maxValue="0"
              :isEnabled="editable && !reloading"
              @valueChange="onPreGain"
            />
            <Label col="2" class="mono" verticalAlignment="center">{{ `${preGain} dB` }}</Label>
          </GridLayout>
        </StackLayout>

        <!-- Bands -->
        <StackLayout>
          <Label class="section-title px-1">{{ localize('eq.bandCount', String(bands.length)) }}</Label>
          <StackLayout v-for="(band, index) in bands" :key="band.bandIndex" class="panel band-panel">
            <GridLayout
              class="band-header"
              columns="auto, *, auto"
              rows="auto"
              @tap="toggleBand(index)"
            >
              <Label col="0" class="mono accent" verticalAlignment="center">{{ band.bandIndex + 1 }}</Label>
              <Label
                col="1"
                class="ml-2"
                verticalAlignment="center"
              >{{ filterTypeName(band.filterType) }}</Label>
              <Label
                col="2"
                class="mono"
                verticalAlignment="center"
              >{{ `${Math.round(band.centerFreq)} Hz  ${expandedBands.has(index) ? '-' : '+'}` }}</Label>
            </GridLayout>

            <!-- `v-if`, not `hidden`: a collapsed row's controls are four native
                 views apiece, and building all 32 rows' worth up front is what made
                 opening the EQ tab stall. Collapsed rows look identical either way. -->
            <StackLayout v-if="expandedBands.has(index)" class="band-controls">
              <Button
                class="choice-button"
                :isEnabled="editable && !reloading"
                @tap="chooseFilterType(index)"
              >{{ filterTypeName(band.filterType) }}</Button>

              <!-- Gain -->
              <GridLayout columns="auto, *, auto" rows="auto" class="mt-2">
              <Label col="0" class="mono muted" verticalAlignment="center">GAIN</Label>
              <Slider
                col="1"
                class="mx-2"
                :value="clampGain(band.gain)"
                minValue="-30"
                maxValue="30"
                :isEnabled="editable && !reloading"
                @valueChange="(e: any) => onGain(index, e.value)"
              />
              <Label
                col="2"
                class="mono"
                verticalAlignment="center"
              >{{ `${band.gain > 0 ? '+' : ''}${band.gain.toFixed(1)} dB` }}</Label>
              </GridLayout>

              <!-- Frequency and Q, committed on edit -->
              <GridLayout columns="auto, *, auto, *" rows="auto" class="mt-1">
              <Label col="0" class="mono muted" verticalAlignment="center">FRQ</Label>
              <TextField
                col="1"
                class="mx-2"
                keyboardType="number"
                :text="String(Math.round(band.centerFreq))"
                :isEnabled="editable && !reloading"
                @textChange="(e: any) => onFreq(index, e.value)"
              />
              <Label col="2" class="mono muted" verticalAlignment="center">Q</Label>
              <TextField
                col="3"
                class="ml-2"
                keyboardType="number"
                :text="String(band.q ?? 0.71)"
                :isEnabled="editable && !reloading"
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
import { localize } from '~/localization';
// Choreographer-backed on Android, so the curve transition is driven by real frame
// callbacks rather than a timer guessing at the display's cadence.
import { cancelAnimationFrame, requestAnimationFrame } from '@nativescript/core/animation-frame';
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'nativescript-vue';

import {
  DS3_FILTER_TYPES,
  DS3_PRE_GAIN_MIN,
  eqBandCountForMode,
  type Ds3EqBand,
} from '~/devices/ds3-protocol';
import { computeEqCurve, curvePeak, type CurvePoint } from '~/devices/eq-curve';
import { EQ_PRESET_NAMES } from '~/devices/fosi-ds3';
import { activeDs3, logError, logInfo, store, syncEqMode, writeSetting } from '~/store/usb-store';

type Band = Ds3EqBand & { q?: number };

/**
 * `shallowRef`, not `ref`: every edit replaces the whole array anyway, so deep
 * reactivity buys nothing and costs a proxy hop on each of the ~3000 band-property
 * reads the curve does per recompute.
 */
const bands = shallowRef<Band[]>([]);
const expandedBands = shallowRef(new Set<number>([0]));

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

/**
 * Animate only when the whole curve is replaced - a preset switch, a reload, or a
 * band reset.
 *
 * Deliberately not on every curve change: dragging a band gain regenerates the
 * curve continuously, and a transition restarted on each tick would always be
 * chasing a value that has already moved on, so the curve would trail the finger
 * instead of tracking it.
 */
let animateNextCurve = false;

function requestCurveAnimation(): void {
  animateNextCurve = true;
}

/**
 * Chart input, deliberately one step behind the band controls.
 *
 * A slider drag fires continuously, and each event would otherwise recompute the
 * whole 32-band response, rebuild the dataset, and hand 96 fresh points across the
 * bridge for ncharts to marshal and redraw - all on the UI thread, which is what
 * made the sliders lag the finger. The bands themselves still update on every
 * event, so the numbers and thumbs stay live; only the curve is coalesced, and at
 * this interval it reads as continuous.
 */
const CURVE_REFRESH_MS = 90;

const curveBands = shallowRef<Band[]>([]);
const curvePreGain = ref(0);

let curveTimer: ReturnType<typeof setTimeout> | undefined;
let curvePending = false;

function publishCurveSource(): void {
  curveBands.value = bands.value;
  curvePreGain.value = preGain.value;
}

/** Leading-edge throttle: draw at once, then at most once per interval after. */
function scheduleCurveUpdate(immediate = false): void {
  if (immediate && curveTimer) {
    clearTimeout(curveTimer);
    curveTimer = undefined;
  }

  if (curveTimer) {
    curvePending = true;
    return;
  }

  publishCurveSource();
  curveTimer = setTimeout(() => {
    curveTimer = undefined;
    if (curvePending) {
      curvePending = false;
      scheduleCurveUpdate();
    }
  }, CURVE_REFRESH_MS);
}

// A whole-curve replacement (preset switch, reload, reset) is drawn immediately so
// its animation is not clipped by the throttle.
watch([bands, preGain], () => scheduleCurveUpdate(animateNextCurve));

const curve = computed(() => computeEqCurve(curveBands.value, curvePreGain.value));

/**
 * What the chart actually draws.
 *
 * Equal to `curve` except while a transition is running, when it holds the
 * interpolated curve for the current frame. See `animateToCurve`.
 */
const displayCurve = shallowRef<CurvePoint[]>([]);

/** The accent, and the muted grey the axes already use. */
const CURVE_COLOR_ACTIVE = '#FF4D00';
const CURVE_COLOR_INACTIVE = '#808080';

/**
 * Whether the curve on screen is the one being heard.
 *
 * The global EQ switch and upsampling both take the whole EQ out of the signal
 * path, so the curve is still worth showing - it is what these settings mean - but
 * drawing it in the accent would claim it is doing something it is not.
 */
const eqActive = computed(() => store.eqEnabled.value && !upsampleActive.value);

const chartData = computed(() => {
  const color = eqActive.value ? CURVE_COLOR_ACTIVE : CURVE_COLOR_INACTIVE;
  return {
    dataSets: [
      {
        label: 'Response',
        // x is the point index, not the frequency: MPAndroidChart has no log scale,
        // so the points are log-spaced by index and the axis labels come from
        // `freqLabels` below. Plotting raw Hz would squash the bass into the corner.
        values: displayCurve.value.map((point, index) => ({ x: index, y: point.y })),
        config: {
          color,
          lineWidth: 2,
          drawCircles: false,
          drawValues: false,
          drawFilled: true,
          fillColor: color,
          fillAlpha: 60,
          mode: 'cubicBezier',
        },
      },
    ],
  };
});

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

// Plain constants rather than computeds: nothing here depends on device state, and
// a stable object identity stops ncharts reconfiguring both axes on every redraw.
const xAxis = {
  position: 'bottom',
  drawGridLines: true,
  // Our own tick row below the chart supplies the frequency labels.
  drawLabels: false,
  gridColor: '#818181',
  textColor: '#808080',
  axisLineColor: '#818181',
};

const yAxis = {
  left: {
    axisMinimum: -30,
    axisMaximum: 30,
    drawGridLines: true,
    gridColor: '#818181',
    textColor: '#808080',
    axisLineColor: '#818181',
  },
  right: { enabled: false },
};

const legend = { enabled: false };
const tickColumns = FREQ_TICKS.map(() => '*').join(', ');
const chartDescription = { enabled: false, text: '' };

/**
 * Transition between two curves by interpolating the data, not the chart.
 *
 * ncharts' `animate({ durationY })` is MPAndroidChart's `animateY`, which scales
 * the whole dataset up from the zero line - it knows nothing about what was on
 * screen before, so every preset switch replayed a grow-from-nothing sweep instead
 * of moving the old curve into the new one. Tweening the y values ourselves is the
 * only way to get a morph, since the points are ours and the chart just draws
 * whatever it is last handed.
 *
 * Both curves are the same log-spaced grid, so point i corresponds to point i and
 * a straight per-point lerp is the right interpolation.
 */
const CURVE_ANIMATION_MS = 450;

let animationFrameId: number | undefined;

function cancelCurveAnimation(): void {
  if (animationFrameId !== undefined) {
    cancelAnimationFrame(animationFrameId);
    animationFrameId = undefined;
  }
}

function animateToCurve(target: CurvePoint[]): void {
  cancelCurveAnimation();

  // First paint has nothing to move from, so grow out of a flat line - which is
  // the sweep the old chart-side animation gave, and the right read for "here is
  // the curve" rather than "the curve changed".
  const from = displayCurve.value.length === target.length
    ? displayCurve.value
    : target.map((point) => ({ x: point.x, y: 0 }));

  const start = Date.now();

  const step = (): void => {
    const elapsed = Date.now() - start;
    const t = Math.min(1, elapsed / CURVE_ANIMATION_MS);
    // EaseOutCubic, matching the easing the chart-side animation used.
    const eased = 1 - Math.pow(1 - t, 3);

    displayCurve.value = target.map((point, index) => ({
      x: point.x,
      y: from[index].y + (point.y - from[index].y) * eased,
    }));

    if (t < 1) {
      animationFrameId = requestAnimationFrame(step);
    } else {
      animationFrameId = undefined;
      // Land exactly on the target rather than on the last interpolated frame.
      displayCurve.value = target;
    }
  };

  animationFrameId = requestAnimationFrame(step);
}

watch(curve, (next) => {
  if (animateNextCurve) {
    animateNextCurve = false;
    animateToCurve(next);
    return;
  }
  // An ordinary edit follows the finger, so it snaps - and it cancels any
  // transition still running, which would otherwise fight the new value.
  cancelCurveAnimation();
  displayCurve.value = next;
});

// Pre-gain is attenuation only on this device.
const preGainSlider = computed(() => Math.max(DS3_PRE_GAIN_MIN, Math.min(0, preGain.value)));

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

function clampGain(gain: number): number {
  return Math.max(-30, Math.min(30, gain));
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

/**
 * Write one band and store what the device echoed back. Coalesced, because
 * slider drags and keystrokes both fire continuously.
 */
let commitTimer: ReturnType<typeof setTimeout> | undefined;
const pendingBands = new Map<number, Band>();
/** Pre-gain rides the same queue, for the same reason: it is a slider too. */
let pendingPreGain: number | undefined;

function scheduleFlush(): void {
  if (commitTimer) {
    clearTimeout(commitTimer);
  }
  commitTimer = setTimeout(flushBands, 160);
}

function commitBand(index: number, changes: Partial<Band>): void {
  const current = bands.value[index];
  if (!current) {
    return;
  }

  const merged: Band = { ...current, ...changes };
  // Show the change immediately; the device confirms it a moment later.
  bands.value = bands.value.map((band, i) => (i === index ? merged : band));
  pendingBands.set(index, merged);
  scheduleFlush();
}

/**
 * Write every queued band, and the pre-gain if it moved.
 *
 * The queue is only drained once the device is actually reachable. `withDevice`
 * refuses to run while another operation is in flight, so clearing the queue up
 * front would silently throw away the user's edit whenever a commit happened to
 * land during a read - retry instead.
 */
function flushBands(): void {
  commitTimer = undefined;
  if (pendingBands.size === 0 && pendingPreGain === undefined) {
    return;
  }

  if (busy.value || !activeDs3()) {
    commitTimer = setTimeout(flushBands, 160);
    return;
  }

  const queued = Array.from(pendingBands.entries());
  pendingBands.clear();
  const queuedPreGain = pendingPreGain;
  pendingPreGain = undefined;

  void withDevice('Writing EQ band', async (ds3) => {
    if (queuedPreGain !== undefined) {
      await ds3.setModeGainAndName(
        modeIndex.value,
        queuedPreGain,
        EQ_PRESET_NAMES[modeIndex.value] ?? '',
      );
    }

    for (const [bandIndex, band] of queued) {
      const echoed = await ds3.setEqBand(modeIndex.value, {
        bandIndex: band.bandIndex,
        filterType: band.filterType,
        centerFreq: band.centerFreq,
        q: band.q ?? 0.71,
        bandwidth: band.bandwidth,
        gain: band.gain,
      });

      // The write is no longer instantaneous, so the finger can have moved on
      // while it was in flight. A queued edit for this band is newer than what the
      // device just echoed, and adopting the echo would drag the slider backwards.
      if (pendingBands.has(bandIndex)) {
        continue;
      }
      bands.value = bands.value.map((existing, i) => (i === bandIndex ? echoed : existing));
    }
  });
}

function onGain(index: number, value: number): void {
  const rounded = Math.round(value * 10) / 10;
  if (bands.value[index]?.gain !== rounded) {
    commitBand(index, { gain: rounded });
  }
}

/**
 * The equality checks in these two matter more than they look.
 *
 * NativeScript fires `textChange` whenever `text` is assigned, including the
 * programmatic assignment that happens when a band row is first mounted or when
 * `bands` is replaced after a read. Without a guard, simply displaying the bands
 * queues a write of every one of them straight back to the device - which is what
 * made preset switching appear to do nothing, since the write raced the read that
 * produced it.
 */
function onFreq(index: number, value: string): void {
  const frequency = Number(value);
  if (!Number.isFinite(frequency) || frequency < 20 || frequency > 20000) {
    return;
  }
  // Compare against what the field is actually displaying, which is rounded.
  const current = bands.value[index];
  if (!current || Math.round(current.centerFreq) === Math.round(frequency)) {
    return;
  }
  commitBand(index, { centerFreq: frequency });
}

function onQ(index: number, value: string): void {
  const q = Number(value);
  if (!Number.isFinite(q) || q <= 0 || q > 20) {
    return;
  }
  const current = bands.value[index];
  if (!current || (current.q ?? 0.71) === q) {
    return;
  }
  commitBand(index, { q });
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

  // Queued rather than written straight through: `withDevice` refuses to run while
  // another operation is in flight, so a direct call here was silently dropped
  // whenever the drag overlapped a band write.
  pendingPreGain = gain;
  scheduleFlush();
}

onMounted(() => {
  if (store.connectedDevice.value) {
    void reload();
  }
});

onUnmounted(() => {
  if (commitTimer) {
    clearTimeout(commitTimer);
    commitTimer = undefined;
  }
  // Best effort: write anything still queued rather than dropping the last edit
  // when the tab goes away. If the device is busy or gone there is nothing useful
  // left to do, so the queue is abandoned rather than retried against a dead panel.
  if ((pendingBands.size > 0 || pendingPreGain !== undefined) && !busy.value && activeDs3()) {
    flushBands();
  }
  pendingBands.clear();
  pendingPreGain = undefined;

  if (curveTimer) {
    clearTimeout(curveTimer);
    curveTimer = undefined;
  }
  cancelCurveAnimation();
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
