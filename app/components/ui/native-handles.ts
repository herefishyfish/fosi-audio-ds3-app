import type { LineChart } from '@nstudio/ncharts';

export interface SwitchNativeState {
  androidView?: android.widget.Switch;
  trackAnimator?: android.animation.ValueAnimator;
}

let nextSwitchId = 1;
let nextChartId = 1;

const switchStates = new Map<number, SwitchNativeState>();
const chartViews = new Map<number, LineChart>();

export function allocateSwitchId(): number {
  return nextSwitchId++;
}

export function ensureSwitchState(id: number): SwitchNativeState {
  let state = switchStates.get(id);
  if (!state) {
    state = {};
    switchStates.set(id, state);
  }
  return state;
}

export function getSwitchState(id: number): SwitchNativeState | undefined {
  return switchStates.get(id);
}

export function deleteSwitchState(id: number): void {
  switchStates.delete(id);
}

export function allocateChartId(): number {
  return nextChartId++;
}

export function getChartView(id: number): LineChart | undefined {
  return chartViews.get(id);
}

export function setChartView(id: number, chart: LineChart): void {
  chartViews.set(id, chart);
}

export function deleteChartView(id: number): void {
  chartViews.delete(id);
}
