"use client";

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import type { Depot, ScheduledStop, Vehicle } from "../app/page";
import type { MapView } from "../lib/mapView";

type CesiumNS = any;
type Lod = "global" | "regional" | "local";
type PathPoint = [number, number];
type RawPathPoint = [number, number, string?];

declare global {
  interface Window {
    Cesium?: CesiumNS;
    CESIUM_BASE_URL?: string;
  }
}

const CESIUM_VERSION = "1.147.0";
const CESIUM_CDN = `https://cdn.jsdelivr.net/npm/cesium@${CESIUM_VERSION}/Build/Cesium`;
const CESIUM_CSS = `${CESIUM_CDN}/Widgets/widgets.css`;
const CESIUM_JS = `${CESIUM_CDN}/Cesium.js`;

const MAX_HEAT_CELLS = 400;
const MAX_LOCAL_VEHICLES = 200;
const MAX_PATH_POINTS = 80;
const MAX_JUMP_DEGREES = 0.75;

const CELL_SIZE: Record<Exclude<Lod, "local">, number> = {
  global: 12,
  regional: 4,
};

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

const WEB_MERCATOR_METERS_PER_PIXEL = 156543.03392804097;
const CESIUM_FOV_RADIANS = Math.PI / 3;

// Approximate the Cesium camera height that matches a Leaflet tile zoom.
function heightFromZoom(
  zoom: number,
  lat: number,
  viewportHeight: number
): number {
  const metersPerPixel =
    (WEB_MERCATOR_METERS_PER_PIXEL * Math.cos((lat * Math.PI) / 180)) /
    Math.pow(2, zoom);
  const height =
    (metersPerPixel * Math.max(viewportHeight, 1)) /
    (2 * Math.tan(CESIUM_FOV_RADIANS / 2));
  return Math.max(1000, Math.min(40000000, height));
}

let cesiumPromise: Promise<CesiumNS> | null = null;

function loadCesium(): Promise<CesiumNS> {
  if (cesiumPromise) return cesiumPromise;

  cesiumPromise = new Promise((resolve, reject) => {
    window.CESIUM_BASE_URL = `${CESIUM_CDN}/`;

    if (!document.querySelector("link[data-cesium-css='true']")) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = CESIUM_CSS;
      link.dataset.cesiumCss = "true";
      document.head.appendChild(link);
    }

    if (window.Cesium) {
      resolve(window.Cesium);
      return;
    }

    const script = document.createElement("script");
    script.src = CESIUM_JS;
    script.async = true;
    script.onload = () => {
      if (!window.Cesium) {
        reject(new Error("Cesium loaded but did not expose window.Cesium"));
        return;
      }
      resolve(window.Cesium);
    };
    script.onerror = () => reject(new Error("Could not load CesiumJS from CDN"));
    document.head.appendChild(script);
  });

  return cesiumPromise;
}

function heatColor(Cesium: CesiumNS, count: number) {
  const hex =
    count >= 20
      ? "#ef4444"
      : count >= 8
        ? "#f97316"
        : count >= 3
          ? "#eab308"
          : "#22d3ee";
  return Cesium.Color.fromCssColorString(hex);
}

function validPosition(v: Vehicle | undefined): v is Vehicle {
  const lat = v?.latitude;
  const lon = v?.longitude;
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
// points cannot draw lines around the globe.
function cleanPath(
  points: RawPathPoint[] | undefined,
  maxPoints = MAX_PATH_POINTS
): PathPoint[] {
  const cleaned: PathPoint[] = [];

  for (const point of points ?? []) {
    if (!Array.isArray(point) || point.length < 2) continue;
    const lat = Number(point[0]);
    const lon = Number(point[1]);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      Math.abs(lat) > 90 ||
      Math.abs(lon) > 180
    ) {
      continue;
    }

    const last = cleaned[cleaned.length - 1];
    if (last) {
      const jump = Math.max(
        Math.abs(lat - last[0]),
        Math.abs(lon - last[1])
      );
      if (jump > MAX_JUMP_DEGREES) cleaned.length = 0;
    }

    cleaned.push([lat, lon]);
    if (cleaned.length >= maxPoints) break;
  }

  return cleaned;
}

function pathPositions(
  Cesium: CesiumNS,
  path: PathPoint[],
  height = 0
) {
  // Route/trail geometry lives on the ellipsoid surface, not at a fixed
  // altitude, so it hugs the globe at every camera angle.
  return Cesium.Cartesian3.fromDegreesArrayHeights(
    path.flatMap(([lat, lon]) => [lon, lat, height])
  );
}

function severityColor(Cesium: CesiumNS, severity: string) {
  return Cesium.Color.fromCssColorString(
    SEVERITY_COLOR[severity] ?? SEVERITY_COLOR.normal
  );
}

interface GlobeMapProps {
  vehicles: Vehicle[];
  depots?: Depot[];
  stops?: ScheduledStop[];
  selectedVehicleId?: string | null;
  onSelect?: (vehicleId: string) => void;
  focusNonce?: number;
  active?: boolean;
}

export interface GlobeMapHandle {
  getView: () => MapView | null;
  applyView: (view: MapView) => void;
}

const GlobeMap = forwardRef<GlobeMapHandle, GlobeMapProps>(function GlobeMap(
  {
    vehicles,
    depots = [],
    stops = [],
    selectedVehicleId,
    onSelect,
    focusNonce,
    active = true,
  },
  ref
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<CesiumNS>(null);
  const entitiesRef = useRef<Map<string, CesiumNS>>(new Map());
  const lodRef = useRef<Lod>("global");
  const vehiclesRef = useRef(vehicles);
  const onSelectRef = useRef(onSelect);
  const activeRef = useRef(active);

  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lod, setLod] = useState<Lod>("global");

  useImperativeHandle(
    ref,
    () => ({
      getView() {
        const Cesium = window.Cesium;
        const viewer = viewerRef.current;
        if (!Cesium || !viewer || viewer.isDestroyed?.()) return null;

        const canvas = viewer.canvas as HTMLCanvasElement;
        const picked = viewer.camera.pickEllipsoid(
          new Cesium.Cartesian2(
            canvas.clientWidth / 2,
            canvas.clientHeight / 2
          ),
          Cesium.Ellipsoid.WGS84
        );
        if (!picked) return null;

        const cartographic = Cesium.Cartographic.fromCartesian(picked);
        return {
          lat: Cesium.Math.toDegrees(cartographic.latitude),
          lon: Cesium.Math.toDegrees(cartographic.longitude),
          height: viewer.camera.positionCartographic.height,
        };
      },
      applyView(view) {
        const Cesium = window.Cesium;
        const viewer = viewerRef.current;
        if (!Cesium || !viewer || viewer.isDestroyed?.()) return;

        const canvas = viewer.canvas as HTMLCanvasElement;
        const height =
          view.height ??
          heightFromZoom(
            view.zoom ?? 4,
            view.lat,
            canvas.clientHeight
          );

        viewer.camera.setView({
          destination: Cesium.Cartesian3.fromDegrees(
            view.lon,
            view.lat,
            height
          ),
          // Use a top-down orientation so the globe centre matches the 2D
          // map centre exactly after the theme switch.
          orientation: {
            heading: 0,
            pitch: -Math.PI / 2,
            roll: 0,
          },
        });
      },
    }),
    []
  );

  useEffect(() => {
    vehiclesRef.current = vehicles;
  }, [vehicles]);

  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  useEffect(() => {
    activeRef.current = active;
  }, [active]);

  // The hidden globe must not keep a WebGL render loop running while the 2D
  // map is being used — that was competing for every animation frame.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed?.()) return;
    viewer.useDefaultRenderLoop = active;
    if (active) viewer.resize();
    containerRef.current?.setAttribute(
      "data-render-loop",
      active ? "on" : "off"
    );
  }, [active, ready]);

  useEffect(() => {
    let destroyed = false;
    let removeCameraListener: (() => void) | null = null;

    loadCesium()
      .then((Cesium) => {
        if (destroyed || !containerRef.current) return;

        const viewer = new Cesium.Viewer(containerRef.current, {
          animation: false,
          timeline: false,
          baseLayerPicker: false,
          geocoder: false,
          homeButton: false,
          sceneModePicker: false,
          navigationHelpButton: false,
          fullscreenButton: false,
          infoBox: false,
          selectionIndicator: false,
          // Satellite imagery without a Cesium ion token. A URL template is
          // used instead of ArcGisMapServerImageryProvider because that
          // provider can fail while deriving tile resources in some builds.
          baseLayer: new Cesium.ImageryLayer(
            new Cesium.UrlTemplateImageryProvider({
              url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
              credit: "Imagery © Esri, Maxar, Earthstar Geographics",
              maximumLevel: 19,
            })
          ),
          terrainProvider: new Cesium.EllipsoidTerrainProvider(),
        });

        viewerRef.current = viewer;
        viewer.useDefaultRenderLoop = activeRef.current;
        viewer.scene.globe.enableLighting = false;
        viewer.scene.globe.showGroundAtmosphere = true;
        viewer.scene.skyAtmosphere.show = true;
        viewer.scene.backgroundColor = Cesium.Color.fromCssColorString(
          "#030712"
        );

        viewer.camera.setView({
          // Wide global view, centred on the demo fleet corridor so manual
          // zooming reveals the vehicles. No automatic fly-to animation.
          destination: Cesium.Cartesian3.fromDegrees(-0.1, 51.5, 30000000),
          orientation: {
            heading: 0,
            pitch: Cesium.Math.toRadians(-90),
            roll: 0,
          },
        });

        const onCameraChange = () => {
          const height = viewer.camera.positionCartographic.height;
          const canvas = viewer.canvas as HTMLCanvasElement;
          const picked = viewer.camera.pickEllipsoid(
            new Cesium.Cartesian2(
              canvas.clientWidth / 2,
              canvas.clientHeight / 2
            ),
            Cesium.Ellipsoid.WGS84
          );
          if (picked) {
            const cartographic = Cesium.Cartographic.fromCartesian(picked);
            containerRef.current?.setAttribute(
              "data-camera-center",
              `${Cesium.Math.toDegrees(cartographic.latitude)},${Cesium.Math.toDegrees(cartographic.longitude)}`
            );
          }
          containerRef.current?.setAttribute(
            "data-camera-height",
            String(Math.round(height))
          );

          const next: Lod =
            height > 8000000
              ? "global"
              : height > 2000000
                ? "regional"
                : "local";
          if (next !== lodRef.current) {
            lodRef.current = next;
            setLod(next);
          }
        };

        const removal = viewer.camera.changed.addEventListener(onCameraChange);
        removeCameraListener =
          typeof removal === "function" ? removal : () => {
            viewer.camera.changed.removeEventListener(onCameraChange);
          };
        onCameraChange();

        setReady(true);
      })
      .catch((err: Error) => setError(err.message));

    return () => {
      destroyed = true;
      const viewer = viewerRef.current;
      if (viewer) {
        if (removeCameraListener) removeCameraListener();
        viewer.destroy();
      }
      viewerRef.current = null;
      entitiesRef.current.clear();
    };
  }, []);

  // Selecting a vehicle in either view focuses the globe on that vehicle.
  useEffect(() => {
    const Cesium = window.Cesium;
    const viewer = viewerRef.current;
    if (!ready || !Cesium || !viewer || !selectedVehicleId) return;

    const selected = vehiclesRef.current.find(
      (v) => v.vehicle_id === selectedVehicleId
    );
    if (!validPosition(selected)) return;

    const height = Math.min(
      viewer.camera.positionCartographic.height || 2000000,
      1500000
    );
    viewer.camera.setView({
      destination: Cesium.Cartesian3.fromDegrees(
        selected.longitude as number,
        selected.latitude as number,
        height
      ),
      orientation: {
        heading: 0,
        pitch: -Math.PI / 2,
        roll: 0,
      },
    });
  }, [selectedVehicleId, focusNonce, ready]);

  // Clicking a vehicle marker selects it for both views.
  useEffect(() => {
    const Cesium = window.Cesium;
    const viewer = viewerRef.current;
    if (!ready || !Cesium || !viewer) return;

    const handleClick = (movement: { position: unknown }) => {
      const picked = viewer.scene.pick(movement.position);
      const id = picked?.id?.id;
      if (typeof id !== "string" || !id.startsWith("vehicle:")) return;
      onSelectRef.current?.(id.slice("vehicle:".length));
    };

    viewer.screenSpaceEventHandler.setInputAction(
      handleClick,
      Cesium.ScreenSpaceEventType.LEFT_CLICK
    );

    return () => {
      // The viewer may already be destroyed if this effect unmounts after the
      // viewer lifecycle effect.
      const current = viewerRef.current;
      if (current && !current.isDestroyed?.()) {
        current.screenSpaceEventHandler.removeInputAction(
          Cesium.ScreenSpaceEventType.LEFT_CLICK
        );
      }
    };
  }, [ready]);

  // Count-based heat cells at global/regional zoom, individual vehicle markers
  // at local zoom. The selected vehicle always keeps its marker, route and
  // trail so both views behave the same way.
  useEffect(() => {
    const Cesium = window.Cesium;
    const viewer = viewerRef.current;
    if (!ready || !Cesium || !viewer) return;

    const seen = new Set<string>();
    containerRef.current?.setAttribute("data-globe-lod", lod);

    const upsertVehicle = (v: Vehicle, isSelected: boolean) => {
      const key = `vehicle:${v.vehicle_id}`;
      seen.add(key);

      const color = severityColor(Cesium, v.severity);
      const position = Cesium.Cartesian3.fromDegrees(
        v.longitude as number,
        v.latitude as number,
        isSelected ? 180 : 120
      );
      const labelText =
        v.vehicle_name ?? v.vehicle_id ?? (v.vehicle_id as string);

      let entity = entitiesRef.current.get(key);
      if (!entity) {
        entity = viewer.entities.add({
          id: key,
          position,
          point: {
            pixelSize: isSelected ? 18 : 12,
            color,
            outlineColor: Cesium.Color.WHITE.withAlpha(0.85),
            outlineWidth: isSelected ? 4 : 2,
          },
          label: {
            text: labelText,
            font: isSelected ? "700 12px sans-serif" : "600 11px sans-serif",
            fillColor: Cesium.Color.WHITE,
            outlineColor: Cesium.Color.BLACK,
            outlineWidth: 3,
            style: Cesium.LabelStyle.FILL_AND_OUTLINE,
            pixelOffset: new Cesium.Cartesian2(0, -20),
          },
        });
        entitiesRef.current.set(key, entity);
      } else {
        entity.position = position;
        entity.point.pixelSize = isSelected ? 18 : 12;
        entity.point.color = color;
        entity.point.outlineWidth = isSelected ? 4 : 2;
        entity.label.text = labelText;
        entity.label.font = isSelected
          ? "700 12px sans-serif"
          : "600 11px sans-serif";
      }
      entity.show = true;
    };

    const upsertPath = (
      key: string,
      path: PathPoint[],
      color: CesiumNS,
      width: number,
      dashed: boolean
    ) => {
      if (path.length < 2) return;
      seen.add(key);

      const positions = pathPositions(Cesium, path);
      const material = dashed
        ? new Cesium.PolylineDashMaterialProperty({
            color: color.withAlpha(0.75),
            dashLength: 8,
          })
        : color.withAlpha(0.9);

      let entity = entitiesRef.current.get(key);
      if (!entity) {
        entity = viewer.entities.add({
          id: key,
          polyline: { positions, width, material },
        });
        entitiesRef.current.set(key, entity);
      } else {
        entity.polyline.positions = positions;
        entity.polyline.width = width;
        entity.polyline.material = material;
      }
      entity.show = true;
    };

    const upsertPoint = (
      key: string,
      lat: number,
      lon: number,
      color: CesiumNS,
      pixelSize: number,
      text: string
    ) => {
      seen.add(key);

      let entity = entitiesRef.current.get(key);
      if (!entity) {
        entity = viewer.entities.add({
          id: key,
          position: Cesium.Cartesian3.fromDegrees(lon, lat, 140),
          point: {
            pixelSize,
            color,
            outlineColor: Cesium.Color.WHITE.withAlpha(0.85),
            outlineWidth: 1,
          },
          label: {
            text,
            font: "600 10px sans-serif",
            fillColor: Cesium.Color.WHITE,
            outlineColor: Cesium.Color.BLACK,
            outlineWidth: 3,
            style: Cesium.LabelStyle.FILL_AND_OUTLINE,
            pixelOffset: new Cesium.Cartesian2(0, -14),
          },
        });
        entitiesRef.current.set(key, entity);
      } else {
        entity.position = Cesium.Cartesian3.fromDegrees(lon, lat, 140);
        entity.point.pixelSize = pixelSize;
        entity.point.color = color;
        entity.label.text = text;
      }
      entity.show = true;
    };

    if (lod === "local") {
      const buckets: Vehicle[][] = [[], [], [], [], [], []];
      for (const v of vehicles) {
        if (!validPosition(v)) continue;
        buckets[SEVERITY_RANK[v.severity] ?? 5].push(v);
      }

      const localVehicles = buckets.flat().slice(0, MAX_LOCAL_VEHICLES);
      containerRef.current?.setAttribute(
        "data-local-vehicles",
        String(localVehicles.length)
      );
      localVehicles.forEach((v) => upsertVehicle(v, false));

      const selectedStops = new Set(
        (vehicles.find(
          (v) => v.vehicle_id === selectedVehicleId
        )?.stops ?? []).map((s) => `${selectedVehicleId}:${s[2] ?? ""}`)
      );

      stops.forEach((stop) => {
        if (
          typeof stop.latitude !== "number" ||
          typeof stop.longitude !== "number"
        ) {
          return;
        }
        const isSelected = selectedStops.has(
          `${stop.vehicle_id}:${stop.stop_name}`
        );
        upsertPoint(
          `stop:${stop.vehicle_id}:${stop.stop_order}`,
          stop.latitude,
          stop.longitude,
          Cesium.Color.fromCssColorString("#38bdf8"),
          isSelected ? 9 : 6,
          isSelected ? stop.stop_name : ""
        );
      });

      depots.forEach((depot) => {
        if (
          typeof depot.latitude !== "number" ||
          typeof depot.longitude !== "number"
        ) {
          return;
        }
        upsertPoint(
          `depot:${depot.depot_id}`,
          depot.latitude,
          depot.longitude,
          Cesium.Color.fromCssColorString("#a855f7"),
          11,
          depot.name
        );
      });
    } else {
      containerRef.current?.setAttribute("data-local-vehicles", "0");
      const cellSize = CELL_SIZE[lod];
      const cells = new Map<
        string,
        { lat: number; lon: number; count: number; affected: number; n: number }
      >();

      for (const v of vehicles) {
        if (!validPosition(v)) continue;

        const lat = v.latitude as number;
        const lon = v.longitude as number;
        const key = `${Math.floor(lat / cellSize)}:${Math.floor(lon / cellSize)}`;
        const cell = cells.get(key) ?? {
          lat: 0,
          lon: 0,
          count: 0,
          affected: 0,
          n: 0,
        };
        cell.lat += lat;
        cell.lon += lon;
        cell.count += 1;
        cell.affected += v.severity !== "normal" ? 1 : 0;
        cell.n += 1;
        cells.set(key, cell);
      }

      const topCells = [...cells.entries()]
        .sort(
          (a, b) =>
            b[1].affected - a[1].affected || b[1].count - a[1].count
        )
        .slice(0, MAX_HEAT_CELLS);
      const cellMeters = cellSize * 111320;

      topCells.forEach(([key, cell]) => {
        const entityKey = `heat:${lod}:${key}`;
        seen.add(entityKey);

        const lat = cell.lat / cell.n;
        const lon = cell.lon / cell.n;
        const radius = Math.min(
          cellMeters * 0.85,
          cellMeters * (0.18 + Math.sqrt(cell.count) * 0.07)
        );
        const color = heatColor(
          Cesium,
          cell.affected > 0 ? cell.affected + 2 : cell.count
        );
        const labelText = `${cell.count}${
          cell.affected > 0 ? ` · ${cell.affected} affected` : ""
        }`;
        containerRef.current?.setAttribute(
          "data-cluster-count",
          String(cell.count)
        );
        containerRef.current?.setAttribute(
          "data-cluster-affected",
          String(cell.affected)
        );

        let entity = entitiesRef.current.get(entityKey);
        if (!entity) {
          entity = viewer.entities.add({
            id: entityKey,
            position: Cesium.Cartesian3.fromDegrees(lon, lat, 20),
            ellipse: {
              semiMajorAxis: radius,
              semiMinorAxis: radius,
              material: color.withAlpha(0.32),
              height: 25,
            },
            label: {
              text: labelText,
              font: "700 12px sans-serif",
              fillColor: Cesium.Color.WHITE,
              outlineColor: Cesium.Color.BLACK,
              outlineWidth: 3,
              style: Cesium.LabelStyle.FILL_AND_OUTLINE,
            },
          });
          entitiesRef.current.set(entityKey, entity);
        } else {
          entity.position = Cesium.Cartesian3.fromDegrees(lon, lat, 20);
          entity.ellipse.semiMajorAxis = radius;
          entity.ellipse.semiMinorAxis = radius;
          entity.ellipse.material = color.withAlpha(0.32);
          entity.label.text = labelText;
        }
        entity.show = true;
      });
    }

    const selected = vehicles.find(
      (v) => v.vehicle_id === selectedVehicleId
    );
    containerRef.current?.setAttribute(
      "data-selected-vehicles",
      selected ? "1" : "0"
    );
    containerRef.current?.setAttribute("data-stops", String(stops.length));
    containerRef.current?.setAttribute("data-depots", String(depots.length));

    if (validPosition(selected)) {
      const route = cleanPath(selected.route, 400);
      const trail = cleanPath(selected.trail, 64);
      containerRef.current?.setAttribute("data-route-points", String(route.length));
      containerRef.current?.setAttribute("data-trail-points", String(trail.length));

      upsertVehicle(selected, true);
      upsertPath(
        "selected:route",
        route,
        Cesium.Color.fromCssColorString("#38bdf8"),
        2,
        true
      );
      upsertPath(
        "selected:trail",
        trail,
        severityColor(Cesium, selected.severity),
        3,
        false
      );
    } else {
      containerRef.current?.setAttribute("data-route-points", "0");
      containerRef.current?.setAttribute("data-trail-points", "0");
    }

    entitiesRef.current.forEach((entity, key) => {
      if (!seen.has(key)) {
        viewer.entities.remove(entity);
        entitiesRef.current.delete(key);
      }
    });
  }, [vehicles, depots, stops, ready, lod, selectedVehicleId]);

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#030712]">
      <div ref={containerRef} data-map="globe" className="absolute inset-0" />
      <div className="pointer-events-none absolute bottom-1 right-2 z-[5] text-[9px] text-gray-500">
        Imagery © Esri, Maxar, Earthstar Geographics
      </div>

      {!ready && !error && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <div className="rounded-full border border-cyan-400/30 bg-gray-950/70 px-4 py-2 text-xs text-cyan-200 backdrop-blur">
            Loading satellite globe…
          </div>
        </div>
      )}

      {error && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <div className="max-w-sm rounded-xl border border-red-800 bg-gray-950/90 p-5 text-center text-sm text-red-200">
            3D globe unavailable: {error}
            <div className="mt-2 text-xs text-gray-400">
              Use 2D view for the live map.
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

export default GlobeMap;
