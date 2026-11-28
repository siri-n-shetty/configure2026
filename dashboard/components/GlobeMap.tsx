"use client";

import { useEffect, useRef, useState } from "react";
import type { Vehicle } from "../app/page";

type CesiumNS = any;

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

const SEVERITY_COLOR: Record<string, string> = {
  normal: "#22c55e",
  warning: "#eab308",
  predicted_breach: "#f97316",
  active_breach: "#ef4444",
};

let cesiumPromise: Promise<CesiumNS> | null = null;

function loadCesium(): Promise<CesiumNS> {
  if (cesiumPromise) return cesiumPromise;

  cesiumPromise = new Promise((resolve, reject) => {
    // Cesium resolves workers/widgets relative to this base URL.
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

interface GlobeMapProps {
  vehicles: Vehicle[];
  selectedVehicleId?: string | null;
  onSelect?: (vehicleId: string) => void;
  heatMode?: boolean;
}

export default function GlobeMap({
  vehicles,
  selectedVehicleId,
  onSelect,
  heatMode = false,
}: GlobeMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<CesiumNS>(null);
  const entitiesRef = useRef<Map<string, CesiumNS>>(new Map());
  const onSelectRef = useRef(onSelect);
  const flownRef = useRef<string | null>(null);

  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  onSelectRef.current = onSelect;

  // Initialise the Cesium viewer once.
  useEffect(() => {
    let destroyed = false;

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
          baseLayer: new Cesium.ImageryLayer(
            new Cesium.OpenStreetMapImageryProvider({
              url: "https://tile.openstreetmap.org/",
            })
          ),
          terrainProvider: new Cesium.EllipsoidTerrainProvider(),
        });

        viewerRef.current = viewer;
        viewer.scene.globe.enableLighting = true;
        viewer.scene.skyAtmosphere.show = true;
        viewer.scene.globe.showGroundAtmosphere = true;
        viewer.scene.backgroundColor = Cesium.Color.fromCssColorString("#050b18");

        // Start wide, then sweep into the fleet's London corridor.
        viewer.camera.setView({
          destination: Cesium.Cartesian3.fromDegrees(-18, 16, 24000000),
        });
        viewer.camera.flyTo({
          destination: Cesium.Cartesian3.fromDegrees(-0.12, 51.5, 480000),
          orientation: {
            heading: Cesium.Math.toRadians(12),
            pitch: Cesium.Math.toRadians(-52),
            roll: 0,
          },
          duration: 4,
        });

        viewer.screenSpaceEventHandler.setInputAction((movement: any) => {
          const picked = viewer.scene.pick(movement.position);
          const id = picked?.id?.id;
          if (typeof id === "string" && !id.includes(":")) {
            onSelectRef.current?.(id);
          }
        }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

        setReady(true);
      })
      .catch((err: Error) => setError(err.message));

    return () => {
      destroyed = true;
      const viewer = viewerRef.current;
      if (viewer) {
        if (window.Cesium) {
          viewer.screenSpaceEventHandler.removeInputAction(
            window.Cesium.ScreenSpaceEventType.LEFT_CLICK
          );
        }
        viewer.destroy();
      }
      viewerRef.current = null;
      entitiesRef.current.clear();
    };
  }, []);

  // Reconcile entities whenever telemetry or display mode changes.
  useEffect(() => {
    const Cesium = window.Cesium;
    const viewer = viewerRef.current;
    if (!ready || !Cesium || !viewer) return;

    const seen = new Set<string>();
    const colorFor = (severity: string, alpha = 1) =>
      Cesium.Color.fromCssColorString(
        SEVERITY_COLOR[severity] ?? SEVERITY_COLOR.normal
      ).withAlpha(alpha);

    const toPositions = (points: any[], height: number) =>
      (points ?? [])
        .filter(
          (p) =>
            Array.isArray(p) &&
            p.length >= 2 &&
            p[0] != null &&
            p[1] != null &&
            !Number.isNaN(Number(p[0])) &&
            !Number.isNaN(Number(p[1]))
        )
        .map((p) =>
          Cesium.Cartesian3.fromDegrees(Number(p[1]), Number(p[0]), height)
        );

    vehicles.forEach((v) => {
      if (v.latitude == null || v.longitude == null) return;
      seen.add(v.vehicle_id);

      const position = Cesium.Cartesian3.fromDegrees(
        v.longitude,
        v.latitude,
        90
      );
      const color = colorFor(v.severity);
      const deviation = Math.max(0, Number(v.deviation ?? 0));
      const label = `${v.vehicle_name ?? v.vehicle_id}  ${
        v.temperature_celsius != null
          ? `${v.temperature_celsius.toFixed(1)}°C`
          : "—"
      }`;

      // Severity marker.
      let marker = entitiesRef.current.get(v.vehicle_id);
      if (!marker) {
        marker = viewer.entities.add({
          id: v.vehicle_id,
          position,
          point: {
            pixelSize: 13,
            color,
            outlineColor: Cesium.Color.WHITE.withAlpha(0.85),
            outlineWidth: 2,
          },
          label: {
            text: label,
            font: "600 12px sans-serif",
            fillColor: Cesium.Color.WHITE,
            outlineColor: Cesium.Color.BLACK,
            outlineWidth: 3,
            style: Cesium.LabelStyle.FILL_AND_OUTLINE,
            pixelOffset: new Cesium.Cartesian2(0, -24),
            distanceDisplayCondition: new Cesium.DistanceDisplayCondition(
              0,
              900000
            ),
          },
        });
        entitiesRef.current.set(v.vehicle_id, marker);
      } else {
        marker.position = position;
        marker.point.color = color;
        marker.point.pixelSize = 12 + Math.min(8, deviation * 2);
        marker.label.text = label;
      }
      marker.show = true;

      // Translucent severity halo for "heat map" mode.
      const heatId = `${v.vehicle_id}:heat`;
      const heatRadius = 900 + Math.min(2800, deviation * 550);
      let heat = entitiesRef.current.get(heatId);
      if (!heat) {
        heat = viewer.entities.add({
          id: heatId,
          position: Cesium.Cartesian3.fromDegrees(
            v.longitude,
            v.latitude,
            8
          ),
          ellipse: {
            semiMajorAxis: heatRadius,
            semiMinorAxis: heatRadius,
            material: color.withAlpha(0.18),
            height: 10,
          },
        });
        entitiesRef.current.set(heatId, heat);
      } else {
        heat.position = Cesium.Cartesian3.fromDegrees(
          v.longitude,
          v.latitude,
          8
        );
        heat.ellipse.semiMajorAxis = heatRadius;
        heat.ellipse.semiMinorAxis = heatRadius;
        heat.ellipse.material = color.withAlpha(0.18);
      }
      heat.show = heatMode;

      // Planned route (dashed cyan) and travelled trail (severity colour).
      const routeId = `${v.vehicle_id}:route`;
      const routePositions = toPositions(v.route ?? [], 40);
      let route = entitiesRef.current.get(routeId);
      if (routePositions.length > 1) {
        if (!route) {
          route = viewer.entities.add({
            id: routeId,
            polyline: {
              positions: routePositions,
              width: 2,
              material: Cesium.Color.CYAN.withAlpha(0.45),
              clampToGround: true,
            },
          });
          entitiesRef.current.set(routeId, route);
        } else {
          route.polyline.positions = routePositions;
        }
        route.show = true;
      } else if (route) {
        route.show = false;
      }

      const trailId = `${v.vehicle_id}:trail`;
      const trailPositions = toPositions(v.trail ?? [], 60);
      let trail = entitiesRef.current.get(trailId);
      if (trailPositions.length > 1) {
        if (!trail) {
          trail = viewer.entities.add({
            id: trailId,
            polyline: {
              positions: trailPositions,
              width: 3,
              material: color.withAlpha(0.9),
              clampToGround: false,
            },
          });
          entitiesRef.current.set(trailId, trail);
        } else {
          trail.polyline.positions = trailPositions;
          trail.polyline.material = color.withAlpha(0.9);
        }
        trail.show = true;
      } else if (trail) {
        trail.show = false;
      }
    });

    // Remove entities for vehicles that disappeared.
    entitiesRef.current.forEach((entity, id) => {
      const baseId = id.split(":")[0];
      if (!seen.has(baseId)) {
        viewer.entities.remove(entity);
        entitiesRef.current.delete(id);
      }
    });
  }, [vehicles, ready, heatMode]);

  // Fly to a vehicle when it is selected from a card or the globe.
  useEffect(() => {
    const Cesium = window.Cesium;
    const viewer = viewerRef.current;
    if (!ready || !Cesium || !viewer || !selectedVehicleId) return;
    if (flownRef.current === selectedVehicleId) return;

    const entity = entitiesRef.current.get(selectedVehicleId);
    if (!entity) return;

    viewer.flyTo(entity, {
      duration: 1.6,
      offset: new Cesium.HeadingPitchRange(
        Cesium.Math.toRadians(8),
        Cesium.Math.toRadians(-42),
        1600
      ),
    });
    flownRef.current = selectedVehicleId;
  }, [selectedVehicleId, ready, vehicles.length]);

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#050b18]">
      <div ref={containerRef} className="absolute inset-0" />

      {!ready && !error && (
        <div className="absolute inset-0 grid place-items-center pointer-events-none">
          <div className="rounded-full border border-cyan-400/30 bg-gray-950/70 px-4 py-2 text-xs text-cyan-200 backdrop-blur">
            Initialising 3D globe…
          </div>
        </div>
      )}

      {error && (
        <div className="absolute inset-0 grid place-items-center pointer-events-none">
          <div className="max-w-sm rounded-xl border border-red-800 bg-gray-950/90 p-5 text-center text-sm text-red-200">
            3D globe unavailable: {error}
            <div className="mt-2 text-xs text-gray-400">
              Use “Enter Operations” for the 2D live map.
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
