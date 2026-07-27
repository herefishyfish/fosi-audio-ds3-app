import type { Ref, ShallowRef } from 'nativescript-vue';

import { DS3_PRE_GAIN_MIN, type Ds3EqBand } from '~/devices/ds3-protocol';
import { EQ_PRESET_NAMES } from '~/devices/fosi-ds3';
import { activeDs3 } from '~/store/usb-store';

type Band = Ds3EqBand & { q?: number };
type Ds3 = NonNullable<ReturnType<typeof activeDs3>>;

interface EqBandEditOptions {
  bands: ShallowRef<Band[]>;
  preGain: Ref<number>;
  modeIndex: Ref<number>;
  busy: Ref<boolean>;
  runDevice: (
    label: string,
    action: (ds3: Ds3) => Promise<void>,
  ) => Promise<void>;
}

/**
 * Optimistic, coalesced EQ editor.
 *
 * Native controls emit continuously while dragging/typing. This keeps the UI
 * immediate, serialises writes behind device reads, and ignores stale echoes
 * when the user has already moved the same band again.
 */
export function useEqBandEdits(options: EqBandEditOptions) {
  const FLUSH_MS = 160;
  const pendingBands = new Map<number, Band>();
  let pendingPreGain: number | undefined;
  let commitTimer: ReturnType<typeof setTimeout> | undefined;

  function scheduleFlush(): void {
    if (commitTimer) {
      clearTimeout(commitTimer);
    }
    commitTimer = setTimeout(flush, FLUSH_MS);
  }

  function commitBand(index: number, changes: Partial<Band>): void {
    const current = options.bands.value[index];
    if (!current) {
      return;
    }
    const merged: Band = { ...current, ...changes };
    options.bands.value = options.bands.value.map(
      (band, bandIndex) => bandIndex === index ? merged : band,
    );
    pendingBands.set(index, merged);
    scheduleFlush();
  }

  function flush(): void {
    commitTimer = undefined;
    if (pendingBands.size === 0 && pendingPreGain === undefined) {
      return;
    }
    if (options.busy.value || !activeDs3()) {
      commitTimer = setTimeout(flush, FLUSH_MS);
      return;
    }

    const queued = Array.from(pendingBands.entries());
    pendingBands.clear();
    const queuedPreGain = pendingPreGain;
    pendingPreGain = undefined;

    void options.runDevice('Writing EQ band', async (ds3) => {
      if (queuedPreGain !== undefined) {
        await ds3.setModeGainAndName(
          options.modeIndex.value,
          queuedPreGain,
          EQ_PRESET_NAMES[options.modeIndex.value] ?? '',
        );
      }

      for (const [index, band] of queued) {
        const echoed = await ds3.setEqBand(options.modeIndex.value, {
          bandIndex: band.bandIndex,
          filterType: band.filterType,
          centerFreq: band.centerFreq,
          q: band.q ?? 0.71,
          bandwidth: band.bandwidth,
          gain: band.gain,
        });

        if (!pendingBands.has(index)) {
          options.bands.value = options.bands.value.map(
            (existing, bandIndex) => bandIndex === index ? echoed : existing,
          );
        }
      }
    });
  }

  function setGain(index: number, value: number): void {
    const rounded = Math.round(value * 10) / 10;
    if (options.bands.value[index]?.gain !== rounded) {
      commitBand(index, { gain: rounded });
    }
  }

  function setFrequency(index: number, value: string): void {
    const frequency = Number(value);
    if (!Number.isFinite(frequency) || frequency < 20 || frequency > 20000) {
      return;
    }
    const current = options.bands.value[index];
    if (!current || Math.round(current.centerFreq) === Math.round(frequency)) {
      return;
    }
    commitBand(index, { centerFreq: frequency });
  }

  function setQ(index: number, value: string): void {
    const q = Number(value);
    if (!Number.isFinite(q) || q <= 0 || q > 20) {
      return;
    }
    const current = options.bands.value[index];
    if (current && (current.q ?? 0.71) !== q) {
      commitBand(index, { q });
    }
  }

  function setPreGain(value: number): void {
    const gain = Math.max(DS3_PRE_GAIN_MIN, Math.min(0, Math.round(value)));
    if (gain === options.preGain.value) {
      return;
    }
    options.preGain.value = gain;
    pendingPreGain = gain;
    scheduleFlush();
  }

  /** Drop optimistic edits that must not run after a wholesale mode reset. */
  function discardPending(): void {
    if (commitTimer) {
      clearTimeout(commitTimer);
      commitTimer = undefined;
    }
    pendingBands.clear();
    pendingPreGain = undefined;
  }

  function dispose(): void {
    if (commitTimer) {
      clearTimeout(commitTimer);
      commitTimer = undefined;
    }
    // Best effort: capture the final edit before this panel is detached.
    if (
      (pendingBands.size > 0 || pendingPreGain !== undefined)
      && !options.busy.value
      && activeDs3()
    ) {
      flush();
    }
    pendingBands.clear();
    pendingPreGain = undefined;
  }

  return {
    commitBand,
    setGain,
    setFrequency,
    setQ,
    setPreGain,
    discardPending,
    dispose,
  };
}
