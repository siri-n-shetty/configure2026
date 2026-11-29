"use client";

import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
} from "recharts";
import type { TempReading } from "../app/page";

interface Props {
  history: TempReading[];
  warnThreshold?: number;
}

interface ChartPoint {
  ts: number;
  engineTemp: number | null;
  severity: string;
}

const WARNING_COLOR = "#d4a72c";
const LINE_COLOR = "#7aa7c7";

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
      r={3}
      fill={WARNING_COLOR}
      stroke="#0d1218"
      strokeWidth={2}
    />
  );
}

export default function TemperatureChart({ history, warnThreshold = 100 }: Props) {
  if (history.length === 0) {
    return (
      <div className="flex h-48 items-center justify-center text-xs text-[#5f6a78]">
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
      <div className="mb-1 text-[10px] text-[#5f6a78]">
        Received engine temperature · warning threshold {warnThreshold}°C
      </div>
      <ResponsiveContainer width="100%" height={220}>
        <LineChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#171e27" vertical={false} />
          <XAxis
            dataKey="ts"
            type="number"
            scale="time"
            domain={["dataMin", "dataMax"]}
            tickFormatter={fmtTime}
            tick={{ fontSize: 10, fill: "#5f6a78" }}
            tickLine={false}
            axisLine={{ stroke: "#202832" }}
            tickCount={5}
          />
          <YAxis
            domain={[observedMin - pad, observedMax + pad]}
            tick={{ fontSize: 10, fill: "#5f6a78" }}
            tickLine={false}
            axisLine={false}
            tickFormatter={(v: number) => `${v.toFixed(0)}°`}
            width={28}
          />
          <Tooltip
            contentStyle={{
              background: "#111820",
              border: "1px solid #202832",
              fontSize: 11,
              borderRadius: 6,
              color: "#e6eaf0",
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
            stroke={LINE_COLOR}
            strokeWidth={1.5}
            dot={(props) => {
              const { key, ...dotProps } = props as { key?: string | number };
              return <TransitionDot key={key} {...dotProps} />;
            }}
            activeDot={{ r: 3, fill: LINE_COLOR }}
            connectNulls={false}
            isAnimationActive={false}
          />
          <ReferenceLine
            y={warnThreshold}
            stroke={WARNING_COLOR}
            strokeDasharray="4 3"
            strokeWidth={1.5}
            label={{
              value: `${warnThreshold}°C`,
              position: "insideTopRight",
              fontSize: 10,
              fill: WARNING_COLOR,
              dy: -4,
            }}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
