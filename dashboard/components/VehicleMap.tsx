"use client";

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Map as LeafletMap } from "leaflet";
import {
  MapContainer,
  TileLayer,
  CircleMarker,
  Popup,
  Polyline,
  Tooltip,
  useMap,
} from "react-leaflet";
import "leaflet/dist/leaflet.css";
import type {
  Depot,
  RoutePoint,
  ScheduledStop,
  TrailPoint,
  Vehicle,
} from "../app/page";
import type { MapView } from "../lib/mapView";

const SEVERITY_COLOR: Record<string, string> = {
  normal: "#22c55e",
  warning: "#eab308",
  predicted_breach: "#f97316",
  active_breach: "#ef4444",
};

const SEVERITY_RANK: Record<string, number> = {
  active_breach: 0,
  predicted_breach: 1,
  warning: 2,
  normal: 3,
};

const MAX_MARKERS = 200;
const MAX_PATH_POINTS = 400;
const MAX_JUMP_DEGREES = 0.75;
const CLUSTER_MIN_ZOOM = 13;

const WEB_MERCATOR_METERS_PER_PIXEL = 156543.03392804097;
const CESIUM_FOV_RADIANS = Math.PI / 3;

// Approximate the Leaflet tile zoom that matches a Cesium camera height.
function zoomFromHeight(height: number, lat: number, viewportHeight: number) {
  const metersPerPixel =
    (Math.max(height, 100) * 2 * Math.tan(CESIUM_FOV_RADIANS / 2)) /
    Math.max(viewportHeight, 1);
  const zoom = Math.log2(
    (WEB_MERCATOR_METERS_PER_PIXEL * Math.cos((lat * Math.PI) / 180)) /
      metersPerPixel
  );
  return Math.max(2, Math.min(18, Math.round(zoom)));
}

function severityLabel(s: string): string {
  return s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function validPosition(lat: unknown, lon: unknown): lat is number {
  return (
    typeof lat === "number" &&
    typeof lon === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lon) <= 180
  );
}

// Drop invalid points and reset the line at implausible jumps so stale GPS
// points cannot draw lines across the world.
function cleanPath(
  points: Array<RoutePoint | TrailPoint> | undefined,
  maxPoints = MAX_PATH_POINTS
): [number, number][] {
  const cleaned: [number, number][] = [];

  for (const point of points ?? []) {
    if (!Array.isArray(point) || point.length < 2) continue;
    const lat = Number(point[0]);
    const lon = Number(point[1]);
    if (!validPosition(lat, lon)) continue;

    const last = cleaned[cleaned.length - 1];
    if (last) {
      const jump = Math.max(
        Math.abs(lat - last[0]),
        Math.abs(lon - last[1])
      );
      if (jump > MAX_JUMP_DEGREES) {
        cleaned.length = 0;
      }
    }

    cleaned.push([lat, lon]);
    if (cleaned.length >= maxPoints) break;
  }

  return cleaned;
}

function MapController({
  vehicles,
  selectedVehicleId,
  focusNonce,
}: {
  vehicles: Vehicle[];
  selectedVehicleId?: string | null;
  focusNonce?: number;
}) {
  const map = useMap();
  const fitted = useRef(false);

  useEffect(() => {
    if (fitted.current) return;
    const positioned = vehicles.filter(
      (v) => validPosition(v.latitude, v.longitude)
    );
    if (positioned.length === 0) return;

    fitted.current = true;
    if (positioned.length === 1) {
      map.setView([positioned[0].latitude!, positioned[0].longitude!], 13);
      return;
    }

    const lats = positioned.map((v) => v.latitude as number);
    const lons = positioned.map((v) => v.longitude as number);
    map.fitBounds(
      [
        [Math.min(...lats), Math.min(...lons)],
        [Math.max(...lats), Math.max(...lons)],
      ],
      { padding: [40, 40], maxZoom: 14 }
    );
  }, [vehicles, map]);

  useEffect(() => {
    if (!selectedVehicleId) return;
    const v = vehicles.find((x) => x.vehicle_id === selectedVehicleId);
    if (validPosition(v?.latitude, v?.longitude)) {
      // Set the view instantly. An animated flyTo fights the user's own
      // drag/zoom and is what made the page feel like it was shaking.
      map.setView([v!.latitude as number, v!.longitude as number], 14, {
        animate: false,
      });
    }
  }, [selectedVehicleId, focusNonce, map]); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
}

function ZoomWatcher({ onZoom }: { onZoom: (zoom: number) => void }) {
  const map = useMap();

  useEffect(() => {
    const sync = () => onZoom(map.getZoom());
    map.on("zoomend", sync);
    sync();
    return () => {
      map.off("zoomend", sync);
    };
  }, [map, onZoom]);

  return null;
}

interface VehicleCluster {
  key: string;
  lat: number;
  lon: number;
  vehicles: Vehicle[];
  affected: number;
}

interface VehicleMapProps {
  vehicles: Vehicle[];
  depots?: Depot[];
  stops?: ScheduledStop[];
  selectedVehicleId?: string | null;
  onSelect?: (vehicleId: string) => void;
  focusNonce?: number;
}

export interface VehicleMapHandle {
  getView: () => MapView | null;
  applyView: (view: MapView) => void;
}

const VehicleMap = forwardRef<VehicleMapHandle, VehicleMapProps>(
  function VehicleMap(
    { vehicles, depots = [], stops = [], selectedVehicleId, onSelect, focusNonce },
    ref
  ) {
    const center: [number, number] = [51.505, -0.09];
    const [map, setMap] = useState<LeafletMap | null>(null);
    const [zoom, setZoom] = useState(12);

  useImperativeHandle(
    ref,
    () => ({
      getView() {
        if (!map) return null;
        const c = map.getCenter();
        return { lat: c.lat, lon: c.lng, zoom: map.getZoom() };
      },
      applyView(view) {
        if (!map) return;
        const zoom =
          view.zoom ??
          zoomFromHeight(view.height ?? 10000000, view.lat, map.getSize().y);
        map.setView([view.lat, view.lon], zoom, { animate: false });
      },
    }),
    [map]
  );

  useEffect(() => {
    if (!map) return;
    const sync = () => {
      const c = map.getCenter();
      const el = map.getContainer();
      el.setAttribute("data-map-center", `${c.lat},${c.lng}`);
      el.setAttribute("data-map-zoom", String(map.getZoom()));
    };
    map.on("moveend zoomend", sync);
    sync();
    return () => {
      map.off("moveend zoomend", sync);
    };
  }, [map]);

  const visibleVehicles = useMemo(() => {
    return [...vehicles]
      .filter((v) => validPosition(v.latitude, v.longitude))
      .sort((a, b) => {
        if (a.vehicle_id === selectedVehicleId) return -1;
        if (b.vehicle_id === selectedVehicleId) return 1;
        return (
          (SEVERITY_RANK[a.severity] ?? 9) -
          (SEVERITY_RANK[b.severity] ?? 9)
        );
      })
      .slice(0, MAX_MARKERS);
  }, [vehicles, selectedVehicleId]);

  const clustered = zoom < CLUSTER_MIN_ZOOM;
  const clusters = useMemo<VehicleCluster[]>(() => {
    if (!clustered) return [];

    // Grid clustering keeps fleet-scale views readable. The cell shrinks as
    // the user zooms in until individual markers take over.
    const cell = Math.pow(2, CLUSTER_MIN_ZOOM - zoom) * 0.015;
    const groups = new Map<string, Vehicle[]>();
    const pool = visibleVehicles.filter(
      (v) => v.vehicle_id !== selectedVehicleId
    );

    for (const v of pool) {
      const lat = v.latitude as number;
      const lon = v.longitude as number;
      const key = `${Math.floor(lat / cell)}:${Math.floor(lon / cell)}`;
      const group = groups.get(key) ?? [];
      group.push(v);
      groups.set(key, group);
    }

    return [...groups.entries()].map(([key, group]) => ({
      key,
      lat: group.reduce((sum, v) => sum + (v.latitude as number), 0) / group.length,
      lon: group.reduce((sum, v) => sum + (v.longitude as number), 0) / group.length,
      vehicles: group,
      affected: group.filter((v) => v.severity !== "normal").length,
    }));
  }, [clustered, visibleVehicles, selectedVehicleId, zoom]);

  const selectedVehicle = vehicles.find(
    (v) => v.vehicle_id === selectedVehicleId
  );
  const route = selectedVehicle ? cleanPath(selectedVehicle.route, 180) : [];
  const trail = selectedVehicle ? cleanPath(selectedVehicle.trail, 64) : [];
  const trailColor =
    SEVERITY_COLOR[selectedVehicle?.severity ?? "normal"] ??
    SEVERITY_COLOR.normal;

  useEffect(() => {
    const el = map?.getContainer();
    if (!el) return;
    el.setAttribute("data-route-points", String(route.length));
    el.setAttribute("data-trail-points", String(trail.length));
    el.setAttribute("data-stops", String(stops.length));
    el.setAttribute("data-depots", String(depots.length));
    el.setAttribute("data-clusters", String(clusters.length));
  }, [map, route.length, trail.length, stops.length, depots.length, clusters.length]);

  const renderVehicle = (v: Vehicle) => {
    const color = SEVERITY_COLOR[v.severity] ?? SEVERITY_COLOR.normal;
    const radius =
      (v.severity === "active_breach" ? 14 : 10) +
      (selectedVehicleId === v.vehicle_id ? 3 : 0);

    return (
      <CircleMarker
        key={v.vehicle_id}
        center={[v.latitude as number, v.longitude as number]}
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
          <div style={{ minWidth: 200, fontFamily: "sans-serif" }}>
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

              {(v.rate_of_change_per_min ?? 0) > 0 && (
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
                    {v.rate_of_change_per_min.toFixed(2)} °C/min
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
              Click a vehicle to show only its planned route and trail.
            </div>
          </div>
        </Popup>
      </CircleMarker>
    );
  };

  return (
    <MapContainer
      ref={setMap}
      center={center}
      zoom={12}
      style={{ width: "100%", height: "100%" }}
      zoomControl={true}
      preferCanvas={true}
      zoomAnimation={false}
      fadeAnimation={false}
      markerZoomAnimation={false}
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />

      <ZoomWatcher onZoom={setZoom} />
      <MapController
        vehicles={vehicles}
        selectedVehicleId={selectedVehicleId}
        focusNonce={focusNonce}
      />

      {route.length > 1 && (
        <Polyline
          positions={route}
          pathOptions={{
            color: "#38bdf8",
            weight: 2,
            opacity: 0.65,
            dashArray: "6 6",
          }}
        />
      )}

      {trail.length > 1 && (
        <Polyline
          positions={trail}
          pathOptions={{ color: trailColor, weight: 3, opacity: 0.9 }}
        />
      )}

      {stops
        .filter((s) => validPosition(s.latitude, s.longitude))
        .map((s) => (
          <CircleMarker
            key={`${s.vehicle_id}:${s.stop_order}`}
            center={[s.latitude, s.longitude]}
            radius={4}
            pathOptions={{
              color: "#e0f2fe",
              fillColor: "#38bdf8",
              fillOpacity: 0.95,
              weight: 1,
            }}
          >
            <Tooltip direction="top">
              {s.stop_name} · {s.vehicle_id}
            </Tooltip>
          </CircleMarker>
        ))}

      {depots
        .filter((d) => validPosition(d.latitude, d.longitude))
        .map((d) => (
          <CircleMarker
            key={d.depot_id}
            center={[d.latitude, d.longitude]}
            radius={7}
            pathOptions={{
              color: "#f5d0fe",
              fillColor: "#a855f7",
              fillOpacity: 0.9,
              weight: 2,
            }}
          >
            <Tooltip direction="top">
              {d.name}
              {d.capacity_pallets != null &&
                ` · ${d.capacity_pallets} pallets`}
            </Tooltip>
          </CircleMarker>
        ))}

      {clustered ? (
        <>
          {clusters.map((cluster) => (
            <CircleMarker
              key={cluster.key}
              center={[cluster.lat, cluster.lon]}
              radius={14 + Math.min(10, cluster.vehicles.length * 2)}
              pathOptions={{
                color: cluster.affected > 0 ? "#f97316" : "#38bdf8",
                fillColor: cluster.affected > 0 ? "#7c2d12" : "#0c4a6e",
                fillOpacity: 0.85,
                weight: 2,
              }}
              eventHandlers={{
                click: () => {
                  const bounds = cluster.vehicles
                    .filter((v) => validPosition(v.latitude, v.longitude))
                    .map((v) => [v.latitude as number, v.longitude as number]);
                  if (bounds.length > 0) {
                    map?.fitBounds(bounds as [[number, number]], {
                      padding: [40, 40],
                      maxZoom: 14,
                    });
                  }
                },
              }}
            >
              <Tooltip permanent direction="center" className="fleet-cluster-tooltip">
                {`${cluster.vehicles.length}${
                  cluster.affected > 0 ? ` · ${cluster.affected} affected` : ""
                }`}
              </Tooltip>
            </CircleMarker>
          ))}
          {selectedVehicle &&
            validPosition(selectedVehicle.latitude, selectedVehicle.longitude) &&
            renderVehicle(selectedVehicle)}
        </>
      ) : (
        visibleVehicles.map(renderVehicle)
      )}
    </MapContainer>
  );
  }
);

export default VehicleMap;
