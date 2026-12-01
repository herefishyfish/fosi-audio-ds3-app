<template>
  <StackLayout class="panel">
    <Label class="section-title" :text="bandsLabel" />
    <ContentView
      height="260"
      backgroundColor="transparent"
      @loaded="onChartLoaded"
      @unloaded="onChartUnloaded"
    />
    <GridLayout :columns="tickColumns" rows="auto" class="mt-1">
      <Label
        v-for="(tick, index) in freqTicks"
        :key="tick"
        :col="index"
        class="mono muted"
        :textAlignment="index === 0 ? 'left' : index === freqTicks.length - 1 ? 'right' : 'center'"
        :text="tick"
      />
    </GridLayout>
    <Label class="mono muted mt-1" textWrap="true" :text="summary" />
  </StackLayout>
</template>

<script lang="ts">
import { Color, type ContentView, type EventData, type View } from '@nativescript/core';
import { LineChart } from '@nstudio/ncharts';
import { defineComponent, type PropType } from 'nativescript-vue';

import {
  allocateChartId,
  deleteChartView,
  getChartView,
  setChartView,
} from '../ui/native-handles';
import type { CurvePoint } from '~/devices/eq-curve';
import { localize } from '~/localization';

export default defineComponent({
  props: {
    points: { type: Array as PropType<CurvePoint[]>, required: true },
    active: { type: Boolean, required: true },
    summary: { type: String, required: true },
  },
  data() {
    return {
      chartId: allocateChartId(),
    };
  },
  computed: {
    bandsLabel(): string {
      return localize('eq.bands');
    },
    freqTicks(): string[] {
      return ['20', '60', '200', '600', '2k', '6k', '20k'];
    },
    tickColumns(): string {
      return '*, *, *, *, *, *, *';
    },
    chartRevision(): string {
      const first = this.points.length > 0 ? this.points[0].y.toFixed(2) : '';
      const mid = this.points.length > 1 ? this.points[Math.floor(this.points.length / 2)].y.toFixed(2) : '';
      const last = this.points.length > 0 ? this.points[this.points.length - 1].y.toFixed(2) : '';
      return `${this.active ? 1 : 0}:${this.points.length}:${first}:${mid}:${last}:${this.summary}`;
    },
  },
  watch: {
    chartRevision(): void {
      this.syncChart();
    },
  },
  methods: {
    onChartLoaded(event: EventData): void {
      const host = event.object as ContentView;
      const chart = new LineChart();
      chart.height = 260;
      chart.backgroundColor = new Color(0, 0, 0, 0);
      chart.touchEnabled = false;
      chart.dragEnabled = false;
      chart.scaleEnabled = false;
      chart.xAxis = {
        position: 'BOTTOM',
        drawGridLines: true,
        drawLabels: false,
        gridColor: '#818181',
        textColor: '#808080',
        axisLineColor: '#818181',
      };
      chart.yAxis = {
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
      chart.legend = { enabled: false };
      chart.chartDescription = { enabled: false, text: '' };
      host.content = chart as unknown as View;
      setChartView(this.chartId, chart);
      this.syncChart();
    },
    onChartUnloaded(): void {
      deleteChartView(this.chartId);
    },
    syncChart(): void {
      const chart = getChartView(this.chartId);
      if (!chart) {
        return;
      }
      const color = this.active ? '#FF4D00' : '#808080';
      chart.data = {
        dataSets: [{
          label: 'Response',
          values: this.points.map((point, index) => ({ x: index, y: point.y })),
          config: {
            color,
            lineWidth: 2,
            drawCircles: false,
            drawValues: false,
            drawFilled: true,
            fillColor: color,
            fillAlpha: 60,
            mode: 'CUBIC_BEZIER',
          },
        }],
      };
    },
  },
});
</script>
