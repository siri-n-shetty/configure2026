"use client";

import { MapContainer, TileLayer, CircleMarker, Popup, Polyline, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect } from "react";
import type { Vehicle } from "../app/page";

const SEVERITY_COLOR: Record<string, string> = {
  normal:           "#22c55e",
  warning:          "#eab308",
  predicted_breach: "#f97316",
  active_breach:    "#ef4444",
  cold_breach:      "#3b82f6",
  recovering:      "#2dd4bf",
  unknown:         "#9ca3af",
};

const SEVERITY_RADIUS: Record<string, number> = {
  normal:           10,
  warning:          12,
  predicted_breach: 14,
  active_breach:    16,
  cold_breach:      14,
};

// UK / NW-Europe bounding box — prevents world-wrap
const UK_BOUNDS: [[number, number], [number, number]] = [[49.0, -10.5], [61.5, 3.0]];

function FitBounds({ vehicles }: { vehicles: Vehicle[] }) {
  const map = useMap();
  useEffect(() => {
    const positioned = vehicles.filter((v) => v.latitude && v.longitude);
    if (positioned.length === 0) return;
    if (positioned.length === 1) {
      map.setView([positioned[0].latitude!, positioned[0].longitude!], 8);
      return;
    }
    const lats = positioned.map((v) => v.latitude!);
    const lons = positioned.map((v) => v.longitude!);
    map.fitBounds(
      [[Math.min(...lats), Math.min(...lons)], [Math.max(...lats), Math.max(...lons)]],
      { padding: [60, 60] }
    );
  }, [vehicles.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

function severityLabel(s: string): string {
  return s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

interface Props {
  vehicles: Vehicle[];
  gpsTrails: Record<string, [number, number][]>;
}

export default function VehicleMap({ vehicles, gpsTrails }: Props) {
  const vehicleMap = Object.fromEntries(vehicles.map((v) => [v.vehicle_id, v]));

  return (
    <MapContainer
      center={[54.0, -2.5]}
      zoom={6}
      style={{ width: "100%", height: "100%" }}
      zoomControl={true}
      maxBounds={UK_BOUNDS}
      maxBoundsViscosity={0.9}
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />

      <FitBounds vehicles={vehicles} />

      {/* GPS trails — solid, colored by vehicle severity */}
      {Object.entries(gpsTrails).map(([vid, positions]) => {
        if (positions.length < 2) return null;
        const severity = vehicleMap[vid]?.severity ?? "normal";
        const color = SEVERITY_COLOR[severity] ?? "#6b7280";
        return (
          <Polyline
            key={`trail-${vid}`}
            positions={positions}
            pathOptions={{ color, weight: 2, opacity: 0.55 }}
          />
        );
      })}

      {/* Vehicle markers */}
      {vehicles
        .filter((v) => v.latitude != null && v.longitude != null)
        .map((v) => {
          const color  = SEVERITY_COLOR[v.severity]  ?? SEVERITY_COLOR.normal;
          const radius = SEVERITY_RADIUS[v.severity] ?? 10;

          return (
            <CircleMarker
              key={v.vehicle_id}
              center={[v.latitude!, v.longitude!]}
              radius={radius}
              pathOptions={{
                color,
                fillColor: color,
                fillOpacity: v.severity === "active_breach" ? 0.9 : 0.75,
                weight: v.severity === "active_breach" ? 3 : 2,
              }}
            >
              <Popup>
                <div style={{ minWidth: 200, fontFamily: "sans-serif" }}>
                  <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4 }}>
                    {v.vehicle_name}
                  </div>
                  <div style={{ color: "#6b7280", fontSize: 12, marginBottom: 8 }}>
                    {v.cargo_type?.replace(/_/g, " ")}
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4, fontSize: 12 }}>
                    <span style={{ color: "#9ca3af" }}>Temperature</span>
                    <span style={{ fontWeight: 600 }}>
                      {v.temperature_celsius?.toFixed(1) ?? "—"}°C
                    </span>

                    <span style={{ color: "#9ca3af" }}>Target</span>
                    <span>{v.setpoint_celsius}°C</span>

                    <span style={{ color: "#9ca3af" }}>Allowed range</span>
                    <span style={{ color: "#d1d5db" }}>
                      {v.min_allowed_celsius ?? "—"}°C – {v.max_allowed_celsius ?? "—"}°C
                    </span>

                    <span style={{ color: "#9ca3af" }}>Deviation</span>
                    <span style={{ color: (v.deviation ?? 0) > 1.5 ? "#ef4444" : "#d1d5db" }}>
                      {v.deviation != null ? `${v.deviation > 0 ? "+" : ""}${v.deviation.toFixed(1)}°C` : "—"}
                    </span>

                    {(v.rate_of_change_per_min ?? 0) !== 0 && (
                      <>
                        <span style={{ color: "#9ca3af" }}>Rate</span>
                        <span style={{ color: (v.rate_of_change_per_min ?? 0) > 0.15 ? "#f97316" : "#d1d5db" }}>
                          {v.rate_of_change_per_min?.toFixed(2)} °C/min
                        </span>
                      </>
                    )}
                  </div>

                  <div
                    style={{
                      marginTop: 8, padding: "3px 8px", borderRadius: 4,
                      display: "inline-block", fontSize: 11, fontWeight: 700,
                      background: color + "33", color,
                    }}
                  >
                    {severityLabel(v.severity)}
                  </div>
                </div>
              </Popup>
            </CircleMarker>
          );
        })}
    </MapContainer>
  );
}
