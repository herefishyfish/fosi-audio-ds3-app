import { Color, View } from '@nativescript/core';

export interface LineChartPoint {
  x: number;
  y: number;
}

export interface LineChartDataSetConfig {
  color?: string;
  lineWidth?: number;
  drawCircles?: boolean;
  drawValues?: boolean;
  drawFilled?: boolean;
  fillColor?: string;
  fillAlpha?: number;
  mode?: string;
}

export interface LineChartDataSet {
  label?: string;
  values: LineChartPoint[];
  config?: LineChartDataSetConfig;
}

export interface LineChartData {
  dataSets: LineChartDataSet[];
}

export interface LineChartXAxis {
  position?: string;
  drawGridLines?: boolean;
  drawLabels?: boolean;
  gridColor?: string;
  textColor?: string;
  axisLineColor?: string;
}

export interface LineChartYAxisSide {
  enabled?: boolean;
  axisMinimum?: number;
  axisMaximum?: number;
  drawGridLines?: boolean;
  gridColor?: string;
  textColor?: string;
  axisLineColor?: string;
}

export interface LineChartYAxis {
  left?: LineChartYAxisSide;
  right?: LineChartYAxisSide;
}

export interface LineChartLegend {
  enabled?: boolean;
}

export interface LineChartDescription {
  enabled?: boolean;
  text?: string;
}

export class LineChart extends View {
  touchEnabled = false;
  dragEnabled = false;
  scaleEnabled = false;
  xAxis: LineChartXAxis = {};
  yAxis: LineChartYAxis = {};
  legend: LineChartLegend = {};
  chartDescription: LineChartDescription = {};

  private _data: LineChartData | undefined;
  private nativeCanvasView: android.widget.ImageView | undefined;
  private lastWidth = 0;
  private lastHeight = 0;

  get data(): LineChartData | undefined {
    return this._data;
  }

  set data(value: LineChartData | undefined) {
    this._data = value;
    this.redraw();
  }

  override createNativeView(): android.widget.ImageView {
    const view = new android.widget.ImageView(this._context);
    view.setScaleType(android.widget.ImageView.ScaleType.FIT_XY);
    this.nativeCanvasView = view;
    return view;
  }

  override disposeNativeView(): void {
    this.nativeCanvasView = undefined;
    super.disposeNativeView();
  }

  override onLayout(left: number, top: number, right: number, bottom: number): void {
    super.onLayout(left, top, right, bottom);
    const width = right - left;
    const height = bottom - top;
    if (width > 0 && height > 0 && (width !== this.lastWidth || height !== this.lastHeight)) {
      this.lastWidth = width;
      this.lastHeight = height;
      this.redraw();
    }
  }

  private redraw(): void {
    const view = this.nativeCanvasView;
    if (!view) {
      return;
    }
    const width = Math.max(this.lastWidth, view.getWidth());
    const height = Math.max(this.lastHeight, view.getHeight());
    if (width <= 0 || height <= 0) {
      return;
    }

    const bitmap = android.graphics.Bitmap.createBitmap(
      width,
      height,
      android.graphics.Bitmap.Config.ARGB_8888,
    );
    const canvas = new android.graphics.Canvas(bitmap);
    const density = view.getResources().getDisplayMetrics().density;

    const padLeft = Math.round(34 * density);
    const padRight = Math.round(10 * density);
    const padTop = Math.round(10 * density);
    const padBottom = Math.round(10 * density);
    const plotW = Math.max(1, width - padLeft - padRight);
    const plotH = Math.max(1, height - padTop - padBottom);

    const yMin = this.yAxis.left?.axisMinimum ?? -30;
    const yMax = this.yAxis.left?.axisMaximum ?? 30;
    const ySpan = Math.max(1, yMax - yMin);
    const mapY = (y: number): number => {
      const clamped = Math.max(yMin, Math.min(yMax, y));
      const ratio = (yMax - clamped) / ySpan;
      return padTop + ratio * plotH;
    };

    const gridColor = new Color(this.yAxis.left?.gridColor ?? '#818181').argb;
    const gridPaint = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
    gridPaint.setColor(gridColor);
    gridPaint.setAlpha(70);
    gridPaint.setStrokeWidth(Math.max(1, density));

    const labelPaint = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
    labelPaint.setColor(new Color(this.yAxis.left?.textColor ?? '#808080').argb);
    labelPaint.setTextSize(10 * density);
    labelPaint.setTextAlign(android.graphics.Paint.Align.RIGHT);

    for (const tick of [-30, -15, 0, 15, 30]) {
      const y = mapY(tick);
      gridPaint.setAlpha(tick === 0 ? 150 : 65);
      canvas.drawLine(padLeft, y, padLeft + plotW, y, gridPaint);
      canvas.drawText(String(tick), padLeft - 6 * density, y + 3.5 * density, labelPaint);
    }

    const vTicks = 6;
    gridPaint.setAlpha(65);
    for (let i = 0; i <= vTicks; i++) {
      const x = padLeft + (plotW * i) / vTicks;
      canvas.drawLine(x, padTop, x, padTop + plotH, gridPaint);
    }

    const dataSet = this._data?.dataSets?.[0];
    const values = dataSet?.values ?? [];
    if (values.length >= 2) {
      const maxX = Math.max(1, values.length - 1);
      const xs: number[] = [];
      const ys: number[] = [];
      for (let i = 0; i < values.length; i++) {
        xs.push(padLeft + (plotW * i) / maxX);
        ys.push(mapY(values[i].y));
      }

      const linePath = new android.graphics.Path();
      linePath.moveTo(xs[0], ys[0]);
      for (let i = 1; i < values.length; i++) {
        linePath.lineTo(xs[i], ys[i]);
      }

      const strokeHex = dataSet?.config?.color ?? '#FF4D00';
      if (dataSet?.config?.drawFilled) {
        const fillPath = new android.graphics.Path(linePath);
        const baselineY = mapY(0);
        fillPath.lineTo(xs[xs.length - 1], baselineY);
        fillPath.lineTo(xs[0], baselineY);
        fillPath.close();

        const fillPaint = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        fillPaint.setStyle(android.graphics.Paint.Style.FILL);
        fillPaint.setColor(new Color(dataSet.config.fillColor ?? strokeHex).argb);
        fillPaint.setAlpha(dataSet.config.fillAlpha ?? 60);
        canvas.drawPath(fillPath, fillPaint);
      }

      const strokePaint = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
      strokePaint.setStyle(android.graphics.Paint.Style.STROKE);
      strokePaint.setColor(new Color(strokeHex).argb);
      strokePaint.setStrokeWidth((dataSet?.config?.lineWidth ?? 2) * density);
      strokePaint.setStrokeJoin(android.graphics.Paint.Join.ROUND);
      strokePaint.setStrokeCap(android.graphics.Paint.Cap.ROUND);
      canvas.drawPath(linePath, strokePaint);
    }

    view.setImageBitmap(bitmap);
  }
}

export function registerNchartsElements(): void {
  // No custom Vue element registration needed in compiled releases.
}
