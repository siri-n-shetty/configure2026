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
  cold_breach: "#3b82f6",
  recovering: "#2dd4bf",
  unknown: "#9ca3af",
};

const SEVERITY_RANK: Record<string, number> = {
  active_breach: 0,
  cold_breach: 0,
  predicted_breach: 1,
  warning: 2,
  recovering: 3,
  normal: 4,
  unknown: 5,
};

const SEVERITY_RADIUS: Record<string, number> = {
  normal: 10,
  warning: 12,
  predicted_breach: 14,
  active_breach: 16,
  cold_breach: 14,
  recovering: 12,
  unknown: 8,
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
      { padding: [60, 60], animate: false }
    );
  }, [vehicles, map]);

  useEffect(() => {
    if (!focusNonce || !selectedVehicleId) return;
    const target = vehicles.find((v) => v.vehicle_id === selectedVehicleId);
    if (!target || !validPosition(target.latitude, target.longitude)) return;
    map.setView(
      [target.latitude as number, target.longitude as number],
      Math.max(map.getZoom(), 12),
      { animate: false }
    );
  }, [focusNonce, selectedVehicleId, vehicles, map]);

  return null;
}

export interface VehicleMapHandle {
  getView: () => MapView | null;
  applyView: (view: MapView) => void;
}

interface VehicleMapProps {
  vehicles: Vehicle[];
  depots?: Depot[];
  stops?: ScheduledStop[];
  selectedVehicleId?: string | null;
  onSelect?: (vehicleId: string) => void;
  focusNonce?: number;
}

const VehicleMap = forwardRef<VehicleMapHandle, VehicleMapProps>(
  function VehicleMap(
    {
      vehicles,
      depots = [],
      stops = [],
      selectedVehicleId,
      onSelect,
      focusNonce,
    },
    ref
  ) {
    const mapRef = useRef<LeafletMap | null>(null);
    const appliedZoomRef = useRef<number | null>(null);
    const preservedHeightRef = useRef<number | null>(null);
    const [zoom, setZoom] = useState(5);

    useImperativeHandle(ref, () => ({
      getView: () => {
        const map = mapRef.current;
        const center = map?.getCenter();
        if (!map || !center) return null;
        const currentZoom = map.getZoom();
        // Round-tripping through the 2D zoom formula must not change the globe
        // camera when the user has not zoomed the flat map.
        const height =
          appliedZoomRef.current === currentZoom &&
          preservedHeightRef.current != null
            ? preservedHeightRef.current
            : 20_000_000 / Math.pow(2, currentZoom);
        return {
          lat: center.lat,
          lon: center.lng,
          height,
          zoom: currentZoom,
        };
      },
      applyView: (view) => {
        const map = mapRef.current;
        if (!map) return;
        const zoom =
          view.zoom ??
          zoomFromHeight(
            view.height ?? 20_000_000,
            view.lat,
            map.getSize().y
          );
        map.setView([view.lat, view.lon], zoom, { animate: false });
        appliedZoomRef.current = zoom;
        preservedHeightRef.current =
          view.height ?? 20_000_000 / Math.pow(2, zoom);
      },
    }));

    useEffect(() => {
      const handler = () => {
        const map = mapRef.current;
        if (map) setZoom(map.getZoom());
      };
      window.addEventListener("map-view-changed", handler);
      return () => window.removeEventListener("map-view-changed", handler);
    }, []);

    const positioned = useMemo(
      () =>
        vehicles.filter(
          (v) => validPosition(v.latitude, v.longitude)
        ),
      [vehicles]
    );

    const clustered = zoom < CLUSTER_MIN_ZOOM;
    const clusters = useMemo(() => {
      if (!clustered) return [];
      const groups = new Map<string, Vehicle[]>();
      const cell = Math.pow(2, Math.max(0, 12 - Math.floor(zoom / 2)));
      for (const v of positioned) {
        const lat = Math.floor((v.latitude as number) / cell);
        const lon = Math.floor((v.longitude as number) / cell);
        const key = `${lat}:${lon}`;
        const list = groups.get(key) ?? [];
        list.push(v);
        groups.set(key, list);
      }
      return [...groups.values()]
        .map((list) => ({
          latitude:
            list.reduce((sum, v) => sum + (v.latitude as number), 0) /
            list.length,
          longitude:
            list.reduce((sum, v) => sum + (v.longitude as number), 0) /
            list.length,
          vehicles: list,
          affected: list.filter(
            (v) => v.severity !== "normal" && v.severity !== "unknown"
          ).length,
        }))
        .sort((a, b) => b.vehicles.length - a.vehicles.length);
    }, [clustered, positioned, zoom]);

    const markers = useMemo(
      () =>
        [...positioned]
          .sort((a, b) => {
            if (a.vehicle_id === selectedVehicleId) return -1;
            if (b.vehicle_id === selectedVehicleId) return 1;
            return (
              (SEVERITY_RANK[a.severity] ?? 9) -
              (SEVERITY_RANK[b.severity] ?? 9)
            );
          })
          .slice(0, MAX_MARKERS),
      [positioned, selectedVehicleId]
    );

    const selected = selectedVehicleId
      ? vehicles.find((v) => v.vehicle_id === selectedVehicleId)
      : undefined;

    const path = useMemo(
      () =>
        selected && selected.vehicle_id === selectedVehicleId
          ? {
              route: cleanPath(selected.route),
              trail: cleanPath(selected.trail, 64),
            }
          : { route: [], trail: [] },
      [selected, selectedVehicleId]
    );

    return (
      <MapContainer
        ref={(map: LeafletMap | null) => {
          mapRef.current = map;
          if (map) {
            map.on("zoomend", () => setZoom(map.getZoom()));
            setZoom(map.getZoom());
          }
        }}
        center={[51.5, -0.12]}
        zoom={5}
        zoomControl={false}
        preferCanvas
        zoomSnap={0.25}
        zoomDelta={0.5}
        wheelPxPerZoomLevel={120}
        fadeAnimation
        zoomAnimation
        markerZoomAnimation
        className="h-full w-full bg-[#0b1220]"
      >
        <TileLayer
          attribution="&copy; OpenStreetMap contributors"
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <MapController
          vehicles={vehicles}
          selectedVehicleId={selectedVehicleId}
          focusNonce={focusNonce}
        />

        {clustered
          ? clusters.map((cluster, index) => (
              <CircleMarker
                key={`cluster-${index}`}
                center={[cluster.latitude, cluster.longitude]}
                radius={Math.min(28, 12 + Math.sqrt(cluster.vehicles.length) * 3)}
                pathOptions={{
                  color: "#22d3ee",
                  weight: 2,
                  fillColor: "#0891b2",
                  fillOpacity: 0.55,
                }}
                eventHandlers={{
                  click: () => {
                    const target = cluster.vehicles.find(
                      (v) => v.severity !== "normal" && v.severity !== "unknown"
                    ) ?? cluster.vehicles[0];
                    if (target) onSelect?.(target.vehicle_id);
                  },
                }}
              >
                <Tooltip direction="top" opacity={1}>
                  <div className="text-[11px]">
                    <div className="font-semibold">
                      {cluster.vehicles.length} vehicles
                    </div>
                    <div className="text-gray-300">
                      {cluster.affected} affected
                    </div>
                  </div>
                </Tooltip>
              </CircleMarker>
            ))
          : markers.map((v) => (
              <CircleMarker
                key={v.vehicle_id}
                center={[v.latitude as number, v.longitude as number]}
                radius={
                  (SEVERITY_RADIUS[v.severity] ?? 10) +
                  (v.vehicle_id === selectedVehicleId ? 4 : 0)
                }
                pathOptions={{
                  color: v.vehicle_id === selectedVehicleId ? "#ffffff" : "#0b1220",
                  weight: v.vehicle_id === selectedVehicleId ? 3 : 1.5,
                  fillColor: SEVERITY_COLOR[v.severity] ?? "#9ca3af",
                  fillOpacity: 0.95,
                }}
                eventHandlers={{ click: () => onSelect?.(v.vehicle_id) }}
              >
                <Popup>
                  <div className="text-xs">
                    <div className="font-semibold">{v.vehicle_name}</div>
                    <div>{v.temperature_celsius?.toFixed(1) ?? "—"}°C</div>
                    <div className="capitalize">
                      {severityLabel(v.severity)}
                    </div>
                  </div>
                </Popup>
              </CircleMarker>
            ))}

        {path.route.length > 1 && (
          <Polyline
            positions={path.route}
            pathOptions={{
              color: "#38bdf8",
              weight: 2,
              opacity: 0.85,
              dashArray: "6 5",
              interactive: false,
            }}
          />
        )}
        {path.trail.length > 1 && (
          <Polyline
            positions={path.trail}
            pathOptions={{
              color:
                SEVERITY_COLOR[selected?.severity ?? "normal"] ?? "#22c55e",
              weight: 3,
              opacity: 0.95,
              interactive: false,
            }}
          />
        )}
        {depots.map((depot) =>
          validPosition(depot.latitude, depot.longitude) ? (
            <CircleMarker
              key={depot.depot_id}
              center={[depot.latitude, depot.longitude]}
              radius={7}
              pathOptions={{
                color: "#c084fc",
                weight: 2,
                fillColor: "#7e22ce",
                fillOpacity: 0.9,
              }}
            >
              <Popup>{depot.name}</Popup>
            </CircleMarker>
          ) : null
        )}
        {stops.map((stop, index) =>
          validPosition(stop.latitude, stop.longitude) ? (
            <CircleMarker
              key={`${stop.vehicle_id}-${stop.stop_order ?? index}`}
              center={[stop.latitude, stop.longitude]}
              radius={5}
              pathOptions={{
                color: "#38bdf8",
                weight: 1,
                fillColor: "#0ea5e9",
                fillOpacity: 0.8,
              }}
            >
              <Popup>{stop.stop_name}</Popup>
            </CircleMarker>
          ) : null
        )}
      </MapContainer>
    );
  }
);

export default VehicleMap;
