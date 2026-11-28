"use client";

import { MapContainer, TileLayer, CircleMarker, Popup, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect } from "react";
import type { Vehicle } from "../app/page";

const SEVERITY_COLOR: Record<string, string> = {
  normal:           "#22c55e",
  warning:          "#eab308",
  predicted_breach: "#f97316",
  active_breach:    "#ef4444",
  cold_breach:      "#3b82f6",
};

const SEVERITY_RADIUS: Record<string, number> = {
  normal:           10,
  warning:          12,
  predicted_breach: 14,
  active_breach:    16,
  cold_breach:      14,
};

function FitBounds({ vehicles }: { vehicles: Vehicle[] }) {
  const map = useMap();
  useEffect(() => {
    const positioned = vehicles.filter((v) => v.latitude && v.longitude);
    if (positioned.length === 0) return;
    if (positioned.length === 1) {
      map.setView([positioned[0].latitude!, positioned[0].longitude!], 13);
      return;
    }
    const lats = positioned.map((v) => v.latitude!);
    const lons = positioned.map((v) => v.longitude!);
    map.fitBounds(
      [[Math.min(...lats), Math.min(...lons)], [Math.max(...lats), Math.max(...lons)]],
      { padding: [40, 40] }
    );
  }, [vehicles.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

function severityLabel(s: string): string {
  return s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export default function VehicleMap({ vehicles }: { vehicles: Vehicle[] }) {
  const center: [number, number] = [51.505, -0.09];

  return (
    <MapContainer
      center={center}
      zoom={12}
      style={{ width: "100%", height: "100%" }}
      zoomControl={true}
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />

      <FitBounds vehicles={vehicles} />

      {vehicles
        .filter((v) => v.latitude != null && v.longitude != null)
        .map((v) => {
          const color = SEVERITY_COLOR[v.severity] ?? SEVERITY_COLOR.normal;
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

                    <span style={{ color: "#9ca3af" }}>Setpoint</span>
                    <span>{v.setpoint_celsius}°C</span>

                    <span style={{ color: "#9ca3af" }}>Deviation</span>
                    <span style={{ color: (v.deviation ?? 0) > 1.5 ? "#ef4444" : "#d1d5db" }}>
                      {v.deviation != null ? `+${v.deviation.toFixed(1)}°C` : "—"}
                    </span>

                    {v.rate_of_change_per_min !== 0 && (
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
                      marginTop: 8,
                      padding: "3px 8px",
                      borderRadius: 4,
                      display: "inline-block",
                      fontSize: 11,
                      fontWeight: 700,
                      background: color + "33",
                      color,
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
