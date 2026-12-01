import type { Ref } from 'nativescript-vue';

import { DS3_PRE_GAIN_MIN, type Ds3ControllerAsync, type EqBand } from '~/devices/ds3-protocol';
import { EQ_PRESET_NAMES } from '~/devices/fosi-ds3';
import { activeDs3 } from '~/store/usb-store';

export interface EqBandEditOptions {
  bands: Ref<EqBand[]>;
  preGain: Ref<number>;
  modeIndex: Ref<number>;
  busy: Ref<boolean>;
  runDevice: (
    label: string,
    action: (ds3: Ds3ControllerAsync) => Promise<void>,
  ) => Promise<void>;
  onChange?: () => void;
}

/**
 * Optimistic, coalesced EQ editor.
 *
 * Native controls emit continuously while dragging/typing. This keeps the UI
 * immediate, serialises writes behind device reads, and ignores stale echoes
 * when the user has already moved the same band again.
 */
export class EqBandEditor {
  private readonly flushMs = 160;
  private readonly pendingBands = new Map<number, EqBand>();
  private pendingPreGain: number | undefined;
  private commitTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly options: EqBandEditOptions) {}

  private scheduleFlush(): void {
    if (this.commitTimer) {
      clearTimeout(this.commitTimer);
    }
    this.commitTimer = setTimeout(() => this.flush(), this.flushMs);
  }

  commitBand(index: number, changes: Partial<EqBand>): void {
    const current = this.options.bands.value[index];
    if (!current) {
      return;
    }
    const merged: EqBand = {
      bandIndex: changes.bandIndex ?? current.bandIndex,
      filterType: changes.filterType ?? current.filterType,
      centerFreq: changes.centerFreq ?? current.centerFreq,
      bandwidth: changes.bandwidth ?? current.bandwidth,
      gain: changes.gain ?? current.gain,
      mode: changes.mode ?? current.mode,
      q: changes.q ?? current.q,
    };
    this.options.bands.value = this.options.bands.value.map(
      (band, bandIndex) => (bandIndex === index ? merged : band),
    );
    this.options.onChange?.();
    this.pendingBands.set(index, merged);
    this.scheduleFlush();
  }

  private flush(): void {
    this.commitTimer = undefined;
    if (this.pendingBands.size === 0 && this.pendingPreGain === undefined) {
      return;
    }
    if (this.options.busy.value || !activeDs3()) {
      this.commitTimer = setTimeout(() => this.flush(), this.flushMs);
      return;
    }

    const queued = Array.from(this.pendingBands.entries());
    this.pendingBands.clear();
    const queuedPreGain = this.pendingPreGain;
    this.pendingPreGain = undefined;

    void this.options.runDevice('Writing EQ band', async (ds3) => {
      if (queuedPreGain !== undefined) {
        await ds3.setModeGainAndName(
          this.options.modeIndex.value,
          queuedPreGain,
          EQ_PRESET_NAMES[this.options.modeIndex.value] ?? '',
        );
      }

      for (const [index, band] of queued) {
        const echoed = await ds3.setEqBand(this.options.modeIndex.value, {
          bandIndex: band.bandIndex,
          filterType: band.filterType,
          centerFreq: band.centerFreq,
          q: band.q ?? 0.71,
          bandwidth: band.bandwidth,
          gain: band.gain,
        });

        if (!this.pendingBands.has(index)) {
          this.options.bands.value = this.options.bands.value.map(
            (existing, bandIndex) => (bandIndex === index ? echoed : existing),
          );
          this.options.onChange?.();
        }
      }
    });
  }

  setGain(index: number, value: number): void {
    const rounded = Math.round(value * 10) / 10;
    if (this.options.bands.value[index]?.gain !== rounded) {
      this.commitBand(index, { gain: rounded });
    }
  }

  setFrequency(index: number, value: string): void {
    const frequency = Number(value);
    if (!Number.isFinite(frequency) || frequency < 20 || frequency > 20000) {
      return;
    }
    const current = this.options.bands.value[index];
    if (!current || Math.round(current.centerFreq) === Math.round(frequency)) {
      return;
    }
    this.commitBand(index, { centerFreq: frequency });
  }

  setQ(index: number, value: string): void {
    const q = Number(value);
    if (!Number.isFinite(q) || q <= 0 || q > 20) {
      return;
    }
    const current = this.options.bands.value[index];
    if (current && (current.q ?? 0.71) !== q) {
      this.commitBand(index, { q });
    }
  }

  setPreGain(value: number): void {
    const gain = Math.max(DS3_PRE_GAIN_MIN, Math.min(0, Math.round(value)));
    if (gain === this.options.preGain.value) {
      return;
    }
    this.options.preGain.value = gain;
    this.options.onChange?.();
    this.pendingPreGain = gain;
    this.scheduleFlush();
  }

  /** Drop optimistic edits that must not run after a wholesale mode reset. */
  discardPending(): void {
    if (this.commitTimer) {
      clearTimeout(this.commitTimer);
      this.commitTimer = undefined;
    }
    this.pendingBands.clear();
    this.pendingPreGain = undefined;
  }

  dispose(): void {
    if (this.commitTimer) {
      clearTimeout(this.commitTimer);
      this.commitTimer = undefined;
    }
    if (
      (this.pendingBands.size > 0 || this.pendingPreGain !== undefined)
      && !this.options.busy.value
      && activeDs3()
    ) {
      this.flush();
    }
    this.pendingBands.clear();
    this.pendingPreGain = undefined;
  }
}

export function useEqBandEdits(options: EqBandEditOptions): EqBandEditor {
  return new EqBandEditor(options);
}
