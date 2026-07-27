<template>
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
    <Label class="mono muted mt-1" textWrap="true">{{ summary }}</Label>
  </StackLayout>
</template>

<script setup lang="ts">
import { computed } from 'nativescript-vue';

import type { CurvePoint } from '~/devices/eq-curve';
import { localize } from '~/localization';

const props = defineProps<{
  points: CurvePoint[];
  active: boolean;
  summary: string;
}>();

const ACTIVE_COLOR = '#FF4D00';
const INACTIVE_COLOR = '#808080';
const FREQ_TICKS = ['20', '60', '200', '600', '2k', '6k', '20k'];

const chartData = computed(() => {
  const color = props.active ? ACTIVE_COLOR : INACTIVE_COLOR;
  return {
    dataSets: [{
      label: 'Response',
      values: props.points.map((point, index) => ({ x: index, y: point.y })),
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
    }],
  };
});

const xAxis = {
  position: 'bottom',
  drawGridLines: true,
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
const chartDescription = { enabled: false, text: '' };
const tickColumns = FREQ_TICKS.map(() => '*').join(', ');
</script>
