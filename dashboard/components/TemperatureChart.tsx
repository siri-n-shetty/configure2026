"use client";

import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import type { TempReading } from "../app/page";

interface Props {
  history: TempReading[];
}

interface ChartPoint {
  ts: number;
  engineTemp: number | null;
  severity: string;
}

const SEVERITY_COLOR: Record<string, string> = {
  warning: "#eab308",
  normal: "#60a5fa",
  unknown: "#9ca3af",
};

function buildData(history: TempReading[]): ChartPoint[] {
  return history.map((r, i) => ({
    ts: r.ts,
    engineTemp: r.temp,
    severity:
      i > 0 && r.severity !== history[i - 1].severity && r.severity !== "normal"
        ? r.severity
        : "normal",
  }));
}

function fmtTime(ts: number) {
  return new Date(ts).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function TransitionDot(props: any) {
  const { cx, cy, payload } = props as {
    cx: number;
    cy: number;
    payload: ChartPoint;
  };
  if (payload?.severity !== "warning") return null;
  return (
    <circle
      cx={cx}
      cy={cy}
      r={4}
      fill={SEVERITY_COLOR.warning}
      stroke="#111827"
      strokeWidth={2}
    />
  );
}

export default function TemperatureChart({ history }: Props) {
  if (history.length === 0) {
    return (
      <div className="flex h-48 items-center justify-center text-sm text-gray-500">
        Collecting received data…
      </div>
    );
  }

  const data = buildData(history);
  const temps = data
    .map((d) => d.engineTemp)
    .filter((v): v is number => v != null && Number.isFinite(v));
  const observedMin = temps.length ? Math.min(...temps) : 0;
  const observedMax = temps.length ? Math.max(...temps) : 100;
  const pad = Math.max(1, (observedMax - observedMin) * 0.15 || 2);

  return (
    <div>
      <div className="mb-1 text-[10px] text-gray-500">
        Received engine temperature · no cargo setpoint or allowed range
      </div>
      <ResponsiveContainer width="100%" height={220}>
        <LineChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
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
            domain={[observedMin - pad, observedMax + pad]}
            tick={{ fontSize: 10, fill: "#6b7280" }}
            tickLine={false}
            axisLine={false}
            tickFormatter={(v: number) => `${v.toFixed(0)}°`}
            width={28}
          />
          <Tooltip
            contentStyle={{
              background: "#111827",
              border: "1px solid #374151",
              fontSize: 12,
              borderRadius: 6,
            }}
            labelFormatter={(value) => fmtTime(Number(value))}
            formatter={(value) => [
              typeof value === "number" ? `${value.toFixed(1)}°C` : "—",
              "Engine temperature",
            ]}
          />
          <Line
            type="linear"
            dataKey="engineTemp"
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
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
