"use client";

import {
  ComposedChart, Line, XAxis, YAxis, CartesianGrid, Tooltip,
  ReferenceLine, ReferenceArea, ResponsiveContainer,
} from "recharts";
import type { TempReading } from "../app/page";

interface Props {
  history: TempReading[];
  setpoint: number;
  minAllowed: number;   // lower boundary (e.g. -25°C) — cold_breach if below
  maxAllowed: number;   // upper boundary (e.g. -18°C) — active_breach if above
  currentRate: number;
}

interface ChartPoint {
  ts: number;
  actual: number | null;
  projected: number | null;
  marker: string | null;
}

const SEVERITY_COLOR: Record<string, string> = {
  warning:          "#eab308",
  predicted_breach: "#f97316",
  active_breach:    "#ef4444",
  cold_breach:      "#3b82f6",
};

function buildData(
  history: TempReading[],
  maxAllowed: number,
  currentRate: number,
): ChartPoint[] {
  const historical: ChartPoint[] = history.map((r, i) => ({
    ts:        r.ts,
    actual:    r.temp,
    projected: null,
    marker:    i > 0 && r.severity !== history[i - 1].severity && r.severity !== "normal"
                 ? r.severity
                 : null,
  }));

  const projected: ChartPoint[] = [];
  if (historical.length > 0 && currentRate > 0.1) {
    const last = history[history.length - 1];
    for (let step = 1; step <= 36; step++) {
      const futureTs   = last.ts + step * 10_000;
      const futureTemp = last.temp + (currentRate / 60) * step * 10;
      if (futureTemp > maxAllowed + 6) break;
      projected.push({ ts: futureTs, actual: null, projected: parseFloat(futureTemp.toFixed(2)), marker: null });
    }
  }

  // Bridge: last historical point also carries projected value so lines connect
  if (projected.length > 0 && historical.length > 0) {
    const last = historical[historical.length - 1];
    historical[historical.length - 1] = { ...last, projected: last.actual };
  }

  return [...historical, ...projected];
}

function doorIntervals(history: TempReading[]): { x1: number; x2: number }[] {
  const intervals: { x1: number; x2: number }[] = [];
  let start: number | null = null;
  for (const r of history) {
    if (r.doorOpen && start === null) start = r.ts;
    if (!r.doorOpen && start !== null) { intervals.push({ x1: start, x2: r.ts }); start = null; }
  }
  if (start !== null) intervals.push({ x1: start, x2: Date.now() });
  return intervals;
}

function fmtTime(ts: number) {
  return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function TransitionDot(props: any) {
  const { cx, cy, payload } = props as { cx: number; cy: number; payload: ChartPoint };
  if (!payload?.marker) return null;
  const color = SEVERITY_COLOR[payload.marker] ?? "#fff";
  return <circle cx={cx} cy={cy} r={5} fill={color} stroke="#111827" strokeWidth={2} />;
}

export default function TemperatureChart({ history, setpoint, minAllowed, maxAllowed, currentRate }: Props) {
  if (history.length === 0) {
    return (
      <div className="flex items-center justify-center h-48 text-gray-500 text-sm">
        Collecting data…
      </div>
    );
  }

  const data   = buildData(history, maxAllowed, currentRate);
  const doors  = doorIntervals(history);

  const allTemps = data.flatMap(d => [d.actual, d.projected]).filter((v): v is number => v != null);
  const yMin     = Math.min(...allTemps, minAllowed - 2);
  const yMax     = Math.max(...allTemps, maxAllowed + 2);
  const yPad     = (yMax - yMin) * 0.12;

  return (
    <ResponsiveContainer width="100%" height={220}>
      <ComposedChart data={data} margin={{ top: 8, right: 52, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#1f2937" vertical={false} />

        <XAxis
          dataKey="ts"
          type="number"
          scale="time"
          domain={["dataMin", "dataMax"]}
          tickFormatter={fmtTime}
          tick={{ fontSize: 10, fill: "#6b7280" }}
          tickLine={false}
          axisLine={{ stroke: "#374151" }}
          tickCount={5}
        />
        <YAxis
          domain={[yMin - yPad, yMax + yPad]}
          tick={{ fontSize: 10, fill: "#6b7280" }}
          tickLine={false}
          axisLine={false}
          tickFormatter={(v: number) => `${v.toFixed(0)}°`}
          width={28}
        />

        {/* Permitted range shading */}
        <ReferenceArea y1={minAllowed} y2={maxAllowed} fill="#22c55e" fillOpacity={0.07} />

        {/* Door-open intervals */}
        {doors.map((iv, i) => (
          <ReferenceArea key={i} x1={iv.x1} x2={iv.x2} fill="#3b82f6" fillOpacity={0.18} />
        ))}

        {/* Setpoint */}
        <ReferenceLine
          y={setpoint} stroke="#6b7280" strokeDasharray="4 2" strokeWidth={1}
          label={{ value: `${setpoint}°C`, position: "right", fontSize: 10, fill: "#9ca3af" }}
        />

        {/* Upper breach threshold */}
        <ReferenceLine
          y={maxAllowed} stroke="#ef4444" strokeDasharray="6 3" strokeWidth={1.5}
          label={{ value: `Max ${maxAllowed}°C`, position: "right", fontSize: 10, fill: "#ef4444" }}
        />

        {/* Lower breach threshold */}
        <ReferenceLine
          y={minAllowed} stroke="#3b82f6" strokeDasharray="6 3" strokeWidth={1.5}
          label={{ value: `Min ${minAllowed}°C`, position: "right", fontSize: 10, fill: "#60a5fa" }}
        />

        {/* Actual temperature line */}
        <Line
           type="linear"
          dataKey="actual"
          stroke="#60a5fa"
          strokeWidth={2}
          dot={(props) => {
            const { key, ...dotProps } = props as { key?: string | number };
            return <TransitionDot key={key} {...dotProps} />;
          }}
          activeDot={{ r: 4, fill: "#60a5fa" }}
          connectNulls={false}
          isAnimationActive={false}
        />

        {/* Trend projection */}
        <Line
           type="linear"
          dataKey="projected"
          stroke="#f97316"
          strokeWidth={1.5}
          strokeDasharray="6 3"
          dot={false}
          connectNulls={false}
          isAnimationActive={false}
        />

        <Tooltip
          contentStyle={{ background: "#111827", border: "1px solid #374151", fontSize: 12, borderRadius: 6 }}
          labelFormatter={fmtTime}
          formatter={(v: unknown, name: string) =>
            [typeof v === "number" ? `${v.toFixed(1)}°C` : "—", name === "actual" ? "Temperature" : "Projected"]
          }
        />
      </ComposedChart>
    </ResponsiveContainer>
  );
}
