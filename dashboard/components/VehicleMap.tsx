"use client";

import { Fragment, useEffect } from "react";
import {
  MapContainer,
  TileLayer,
  CircleMarker,
  Popup,
  Polyline,
  useMap,
} from "react-leaflet";
import "leaflet/dist/leaflet.css";
import type { Vehicle } from "../app/page";

const SEVERITY_COLOR: Record<string, string> = {
  normal: "#22c55e",
  warning: "#eab308",
  predicted_breach: "#f97316",
  active_breach: "#ef4444",
};

const SEVERITY_RADIUS: Record<string, number> = {
  normal: 10,
  warning: 12,
  predicted_breach: 14,
  active_breach: 16,
};

function severityLabel(s: string): string {
  return s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function MapController({
  vehicles,
  selectedVehicleId,
}: {
  vehicles: Vehicle[];
  selectedVehicleId?: string | null;
}) {
  const map = useMap();

  useEffect(() => {
    const positioned = vehicles.filter(
      (v) => v.latitude != null && v.longitude != null
    );
    if (positioned.length === 0) return;
    if (positioned.length === 1) {
      map.setView([positioned[0].latitude!, positioned[0].longitude!], 13);
      return;
    }
    const lats = positioned.map((v) => v.latitude!);
    const lons = positioned.map((v) => v.longitude!);
    map.fitBounds(
      [
        [Math.min(...lats), Math.min(...lons)],
        [Math.max(...lats), Math.max(...lons)],
      ],
      { padding: [40, 40] }
    );
  }, [vehicles.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!selectedVehicleId) return;
    const v = vehicles.find((x) => x.vehicle_id === selectedVehicleId);
    if (v?.latitude != null && v.longitude != null) {
      map.flyTo([v.latitude, v.longitude], 14, { duration: 1.1 });
    }
  }, [selectedVehicleId]); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
}

interface VehicleMapProps {
  vehicles: Vehicle[];
  selectedVehicleId?: string | null;
  onSelect?: (vehicleId: string) => void;
}

export default function VehicleMap({
  vehicles,
  selectedVehicleId,
  onSelect,
}: VehicleMapProps) {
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

      <MapController vehicles={vehicles} selectedVehicleId={selectedVehicleId} />

      {vehicles.map((v) => {
        const color = SEVERITY_COLOR[v.severity] ?? SEVERITY_COLOR.normal;
        const route = (v.route ?? [])
          .filter((p) => Array.isArray(p) && p.length >= 2)
          .map((p) => [Number(p[0]), Number(p[1])] as [number, number]);
        const trail = (v.trail ?? [])
          .filter((p) => Array.isArray(p) && p.length >= 2)
          .map((p) => [Number(p[0]), Number(p[1])] as [number, number]);

        return (
          <Fragment key={`${v.vehicle_id}-paths`}>
            {route.length > 1 && (
              <Polyline
                positions={route}
                pathOptions={{
                  color: "#38bdf8",
                  weight: 2,
                  opacity: 0.4,
                  dashArray: "6 6",
                }}
              />
            )}
            {trail.length > 1 && (
              <Polyline
                positions={trail}
                pathOptions={{ color, weight: 3, opacity: 0.9 }}
              />
            )}
          </Fragment>
        );
      })}

      {vehicles
        .filter((v) => v.latitude != null && v.longitude != null)
        .map((v) => {
          const color = SEVERITY_COLOR[v.severity] ?? SEVERITY_COLOR.normal;
          const radius =
            (SEVERITY_RADIUS[v.severity] ?? 10) +
            (selectedVehicleId === v.vehicle_id ? 3 : 0);

          return (
            <CircleMarker
              key={v.vehicle_id}
              center={[v.latitude!, v.longitude!]}
              radius={radius}
              pathOptions={{
                color,
                fillColor: color,
                fillOpacity: v.severity === "active_breach" ? 0.9 : 0.75,
                weight: selectedVehicleId === v.vehicle_id ? 4 : 2,
              }}
              eventHandlers={{ click: () => onSelect?.(v.vehicle_id) }}
            >
              <Popup>
                <div style={{ minWidth: 210, fontFamily: "sans-serif" }}>
                  <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4 }}>
                    {v.vehicle_name}
                  </div>
                  <div style={{ color: "#6b7280", fontSize: 12, marginBottom: 8 }}>
                    {v.cargo_type?.replace(/_/g, " ")}
                    {v.speed_kmh != null && ` · ${v.speed_kmh.toFixed(0)} km/h`}
                  </div>

                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 1fr",
                      gap: 4,
                      fontSize: 12,
                    }}
                  >
                    <span style={{ color: "#9ca3af" }}>Temperature</span>
                    <span style={{ fontWeight: 600 }}>
                      {v.temperature_celsius?.toFixed(1) ?? "—"}°C
                    </span>

                    <span style={{ color: "#9ca3af" }}>Setpoint</span>
                    <span>{v.setpoint_celsius}°C</span>

                    <span style={{ color: "#9ca3af" }}>Deviation</span>
                    <span
                      style={{
                        color: (v.deviation ?? 0) > 1.5 ? "#ef4444" : "#d1d5db",
                      }}
                    >
                      {v.deviation != null
                        ? `${v.deviation >= 0 ? "+" : ""}${v.deviation.toFixed(1)}°C`
                        : "—"}
                    </span>

                    {v.rate_of_change_per_min !== 0 && (
                      <>
                        <span style={{ color: "#9ca3af" }}>Rate</span>
                        <span
                          style={{
                            color:
                              (v.rate_of_change_per_min ?? 0) > 0.15
                                ? "#f97316"
                                : "#d1d5db",
                          }}
                        >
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

                  <div style={{ marginTop: 8, fontSize: 10, color: "#6b7280" }}>
                    Dashed blue = planned route · solid colour = travelled trail
                  </div>
                </div>
              </Popup>
            </CircleMarker>
          );
        })}
    </MapContainer>
  );
}
