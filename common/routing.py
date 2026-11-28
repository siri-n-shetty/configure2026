"""Dynamic synthetic routing helpers shared by the API and simulator.

No vehicle IDs or stop coordinates are hardcoded here. The simulator generates
a fresh fleet and a fresh set of stops on every run, then asks OSRM to turn
each stop sequence into road geometry. The API only consumes what the
simulator publishes.
"""

import json
import math
import random
from dataclasses import dataclass
from typing import List, Tuple, Optional
from urllib.request import Request, urlopen

Point = Tuple[float, float]
Stop = Tuple[float, float, str]

# Random stops are generated inside this synthetic London operating area.
SERVICE_BBOX = {
    "min_lat": 51.46,
    "max_lat": 51.56,
    "min_lon": -0.26,
    "max_lon": -0.02,
}

OSRM_URL = "https://router.project-osrm.org/route/v1/driving"

NAME_PREFIXES = [
    "MedSupply",
    "FreshFood",
    "PharmaExpress",
    "FoodChain",
    "BioCourier",
    "ColdLink",
    "VaxTransit",
    "HarvestLine",
]

CARGO_PROFILES = [
    ("insulin", -20.0),
    ("fresh_produce", 4.0),
    ("vaccines", -20.0),
    ("frozen_goods", -18.0),
    ("blood_samples", 4.0),
    ("biologics", -20.0),
    ("dairy", 4.0),
    ("seafood", -18.0),
]


@dataclass
class RoadPath:
    points: List[Point]
    distances: List[float]
    stop_distances: List[float]
    source: str


def distance_m(a: Point, b: Point) -> float:
    """Haversine distance between (lat, lon) pairs."""
    lat1, lon1 = math.radians(a[0]), math.radians(a[1])
    lat2, lon2 = math.radians(b[0]), math.radians(b[1])
    dlat, dlon = lat2 - lat1, lon2 - lon1
    h = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 6371000.0 * 2 * math.asin(math.sqrt(h))


def cumulative_distances(points: List[Point]) -> List[float]:
    totals = [0.0]
    for i in range(1, len(points)):
        totals.append(totals[-1] + distance_m(points[i - 1], points[i]))
    return totals


def interpolate_point(
    points: List[Point], distances: List[float], metres: float
) -> Point:
    """Return the position at a given distance along the path."""
    if not points:
        return (0.0, 0.0)
    if len(points) == 1:
        return points[0]

    target = max(0.0, min(metres, distances[-1]))
    lo, hi = 0, len(distances) - 1
    while lo < hi - 1:
        mid = (lo + hi) // 2
        if distances[mid] <= target:
            lo = mid
        else:
            hi = mid

    span = distances[hi] - distances[lo]
    fraction = 0.0 if span <= 0 else (target - distances[lo]) / span
    a, b = points[lo], points[hi]
    return (
        a[0] + (b[0] - a[0]) * fraction,
        a[1] + (b[1] - a[1]) * fraction,
    )


def _append_point(
    points: List[Point], distances: List[float], point: Point
) -> None:
    if points and distance_m(points[-1], point) < 0.5:
        return
    if points:
        distances.append(distances[-1] + distance_m(points[-1], point))
    else:
        distances.append(0.0)
    points.append(point)


def _osrm_leg(
    start: Point, end: Point, timeout: float = 8.0
) -> Optional[List[Point]]:
    coords = f"{start[1]:.6f},{start[0]:.6f};{end[1]:.6f},{end[0]:.6f}"
    url = f"{OSRM_URL}/{coords}?overview=false&geometries=geojson&steps=true"
    request = Request(
        url,
        headers={"User-Agent": "configure-2026-coldchain-demo/1.0"},
    )
    try:
        with urlopen(request, timeout=timeout) as response:
            payload = json.load(response)
    except Exception:
        return None

    if payload.get("code") != "Ok" or not payload.get("routes"):
        return None

    points: List[Point] = []
    distances: List[float] = []
    for leg in payload["routes"][0].get("legs", []):
        for step in leg.get("steps", []):
            for lon, lat in step.get("geometry", {}).get("coordinates", []):
                _append_point(
                    points, distances, (round(float(lat), 6), round(float(lon), 6))
                )

    return points if len(points) >= 2 else None


def build_road_path(stops: List[Stop]) -> RoadPath:
    """Build one road path from a generated stop sequence."""
    points: List[Point] = []
    distances: List[float] = []
    stop_distances: List[float] = [0.0]
    source = "osrm"

    for index in range(len(stops) - 1):
        start = (stops[index][0], stops[index][1])
        end = (stops[index + 1][0], stops[index + 1][1])
        leg = _osrm_leg(start, end)
        if leg is None:
            source = "mixed-fallback"
            leg = [start, end]

        for point in leg:
            _append_point(points, distances, point)
        stop_distances.append(distances[-1])

    if len(points) < 2:
        return RoadPath(
            [(s[0], s[1]) for s in stops],
            cumulative_distances([(s[0], s[1]) for s in stops]),
            cumulative_distances([(s[0], s[1]) for s in stops]),
            "straight-fallback",
        )

    return RoadPath(points, distances, stop_distances, source)


def random_point(rng: random.Random) -> Point:
    return (
        round(rng.uniform(SERVICE_BBOX["min_lat"], SERVICE_BBOX["max_lat"]), 6),
        round(rng.uniform(SERVICE_BBOX["min_lon"], SERVICE_BBOX["max_lon"]), 6),
    )


def _spaced_points(
    rng: random.Random, count: int, existing: Optional[List[Point]] = None
) -> List[Point]:
    points: List[Point] = []
    existing = existing or []
    for _ in range(count):
        for _attempt in range(40):
            candidate = random_point(rng)
            if all(distance_m(candidate, p) > 900 for p in existing + points):
                break
        points.append(candidate)
    return points


def generate_fleet(
    fleet_size: int,
    stops_per_vehicle: int,
    seed: Optional[int] = None,
) -> Tuple[dict, List[dict], str]:
    """Generate vehicles, dynamic stops, road paths and depots.

    fleet_size and stops_per_vehicle come from environment variables, so no
    vehicle ID or stop list is baked into the source.
    """
    rng = random.Random(seed)
    fleet: dict = {}
    all_points: List[Point] = []
    source = "osrm"

    for index in range(fleet_size):
        vid = f"V{index + 1:03d}"
        cargo, setpoint = CARGO_PROFILES[index % len(CARGO_PROFILES)]
        name = f"{NAME_PREFIXES[index % len(NAME_PREFIXES)]}-{index + 1:02d}"

        points = _spaced_points(rng, stops_per_vehicle, all_points)
        all_points.extend(points)
        stops: List[Stop] = [
            (lat, lon, f"Stop {index + 1}-{stop_index + 1}")
            for stop_index, (lat, lon) in enumerate(points)
        ]
        path = build_road_path(stops)
        if path.source != "osrm":
            source = path.source

        fleet[vid] = {
            "vid": vid,
            "name": name,
            "cargo": cargo,
            "setpoint": setpoint,
            "stops": stops,
            "road_path": path,
        }

    depot_points = _spaced_points(rng, max(2, fleet_size // 2), all_points)
    depots = [
        {
            "depot_id": f"D-{index + 1:02d}",
            "name": f"Cold Depot {chr(65 + index)}",
            "latitude": lat,
            "longitude": lon,
            "capacity_pallets": rng.randint(180, 480),
        }
        for index, (lat, lon) in enumerate(depot_points)
    ]

    print(f"[routing] Generated {len(fleet)} dynamic routes ({source})")
    return fleet, depots, source
