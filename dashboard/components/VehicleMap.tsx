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
import { icon } from "leaflet";
import {
  MapContainer,
  TileLayer,
  CircleMarker,
  Marker,
  Popup,
  Polyline,
  Tooltip,
  useMap,
} from "react-leaflet";
import "leaflet/dist/leaflet.css";
import type { TrailPoint, Vehicle } from "../app/page";
import type { MapView } from "../lib/mapView";
import { buildVehicleNumbers, vehicleNumberLabel } from "../lib/vehicle";
import { truckMarkerImage } from "../lib/truckMarker";

const SEVERITY_COLOR: Record<string, string> = {
  warning: "#d4a72c",
  unknown: "#8b95a3",
  normal: "#4f9e78",
};

const TRAIL_COLOR = "#7aa7c7";

const SEVERITY_RANK: Record<string, number> = {
  warning: 0,
  unknown: 1,
  normal: 2,
};

const SEVERITY_RADIUS: Record<string, number> = {
  warning: 12,
  unknown: 8,
  normal: 10,
};

const MAX_MARKERS = 200;
const MAX_PATH_POINTS = 400;
const MAX_JUMP_DEGREES = 0.5;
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
  return (
    { warning: "Attention", unknown: "Unknown / stale", normal: "Nominal" }[s] ??
    "Unknown / stale"
  );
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

function longitudeDelta(a: number, b: number): number {
  const delta = Math.abs(a - b);
  return Math.min(delta, 360 - delta);
}

// Split the trail at implausible jumps so a telemetry feed that relocates a
// truck between samples cannot draw random lines across the map.
function cleanPath(
  points: TrailPoint[] | undefined,
  maxPoints = MAX_PATH_POINTS
): [number, number][][] {
  const segments: [number, number][][] = [];
  let current: [number, number][] = [];
  let count = 0;

  for (const point of points ?? []) {
    if (!Array.isArray(point) || point.length < 2) continue;
    const lat = Number(point[0]);
    const lon = Number(point[1]);
    if (!validPosition(lat, lon)) continue;

    const next: [number, number] = [lat, lon];
    const last = current[current.length - 1];
    if (
      last &&
      (Math.abs(lat - last[0]) > MAX_JUMP_DEGREES ||
        longitudeDelta(lon, last[1]) > MAX_JUMP_DEGREES)
    ) {
      if (current.length > 1) segments.push(current);
      current = [];
    }
    current.push(next);
    count += 1;
    if (count >= maxPoints) break;
  }

  if (current.length > 1) segments.push(current);
  return segments;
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
  selectedVehicleId?: string | null;
  onSelect?: (vehicleId: string) => void;
  focusNonce?: number;
}

const VehicleMap = forwardRef<VehicleMapHandle, VehicleMapProps>(
  function VehicleMap(
    { vehicles, selectedVehicleId, onSelect, focusNonce },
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

    const vehicleNumbers = buildVehicleNumbers(vehicles.map((v) => v.vehicle_id));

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

    const trailSegments = useMemo(
      () =>
        selected && selected.vehicle_id === selectedVehicleId
          ? cleanPath(selected.trail, 64)
          : [],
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
        className="h-full w-full bg-[#080b10]"
      >
        <TileLayer
          attribution="&copy; OpenStreetMap contributors"
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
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
                  color: "#718493",
                  weight: 1.5,
                  fillColor: "#3a4653",
                  fillOpacity: 0.7,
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
                    <div className="text-[#8b95a3]">
                      {cluster.affected} affected
                    </div>
                  </div>
                </Tooltip>
              </CircleMarker>
            ))
          : markers.map((v) => (
              <Marker
                key={v.vehicle_id}
                position={[v.latitude as number, v.longitude as number]}
                icon={icon({
                  iconUrl: truckMarkerImage(v.severity, v.vehicle_id === selectedVehicleId),
                  iconSize: v.vehicle_id === selectedVehicleId ? [40, 40] : [32, 32],
                  iconAnchor: v.vehicle_id === selectedVehicleId ? [20, 20] : [16, 16],
                  popupAnchor: [0, -18],
                })}
                title={`Vehicle ${v.vehicle_id}: ${severityLabel(v.severity)}`}
                eventHandlers={{ click: () => onSelect?.(v.vehicle_id) }}
              >
                <Popup>
                  <div className="text-xs">
                    <div className="font-semibold">
                      {v.vehicle_id
                        ? vehicleNumberLabel(v.vehicle_id, vehicleNumbers)
                        : v.vehicle_name}
                    </div>
                    {v.vehicle_id && (
                      <div className="text-[10px] text-[#6b7280]">{v.vehicle_id}</div>
                    )}
                    <div>
                      {(v.engine_temp_c ?? v.temperature_celsius)?.toFixed(1) ?? "—"}°C{" "}
                      <span className="text-[#5f6a78]">engine</span>
                    </div>
                    <div>{severityLabel(v.severity)}</div>
                  </div>
                </Popup>
              </Marker>
            ))}

        {trailSegments.map((segment, index) => (
          <Polyline
            key={`trail-${index}`}
            positions={segment}
            pathOptions={{
              color: TRAIL_COLOR,
              weight: 2,
              opacity: 0.7,
              interactive: false,
            }}
          />
        ))}
      </MapContainer>
    );
  }
);

export default VehicleMap;
