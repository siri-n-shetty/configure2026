"use client";

interface Props {
  label: string;
  timestamp: string;
  frame: number;
  frameCount: number;
  playing: boolean;
  speed: number;
  onTogglePlay: () => void;
  onSeek: (frame: number) => void;
  onSpeed: (speed: number) => void;
}

function timeText(value: string): string {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed)
    ? `${new Date(parsed).toISOString().slice(11, 19)}Z`
    : value;
}

export default function ReplayControls({
  label,
  timestamp,
  frame,
  frameCount,
  playing,
  speed,
  onTogglePlay,
  onSeek,
  onSpeed,
}: Props) {
  return (
    <div className="ui-panel w-[min(680px,calc(100%-2rem))] rounded-md px-3 py-2 text-[11px]">
      <div className="flex items-center gap-3">
        <span className="ui-kicker">{label}</span>
        <span className="font-mono ui-muted">{timeText(timestamp)}</span>
        <span className="ui-muted">
          {frame + 1}/{frameCount}
        </span>
        <button
          type="button"
          onClick={onTogglePlay}
          className="ui-button ml-auto"
          aria-label={playing ? "Pause replay" : "Play replay"}
        >
          {playing ? "Pause" : "Play"}
        </button>
        <select
          value={speed}
          onChange={(event) => onSpeed(Number(event.target.value))}
          className="ui-raised rounded px-1.5 py-0.5 text-[11px] text-[#c7ced8]"
          aria-label="Replay speed"
        >
          <option value={0.5}>0.5×</option>
          <option value={1}>1×</option>
          <option value={2}>2×</option>
        </select>
      </div>
      <input
        type="range"
        min={0}
        max={Math.max(0, frameCount - 1)}
        value={frame}
        onChange={(event) => onSeek(Number(event.target.value))}
        className="mt-2 h-1 w-full cursor-pointer accent-[#8b95a3]"
        aria-label="Replay position"
      />
      <div className="mt-1 text-[10px] ui-muted">
        Static recorded receive-only events · brief is a recorded snapshot · not a live Kafka connection
      </div>
    </div>
  );
}
