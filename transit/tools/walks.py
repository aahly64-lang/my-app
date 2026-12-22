"""Build a bounded, offline walking-distance index from public OSM paths.

Run with osmium 4.4.0. Derived footpath data is ODbL 1.0, © OpenStreetMap contributors.
Estimates only. We do not infer street crossings, access to platforms or indoor paths.
"""

import hashlib
import heapq
import lzma
import math
import sqlite3
import sys
from collections import defaultdict
from pathlib import Path

# Large terminals have GTFS coordinates inside the building. Route to the adjacent
# public pedestrian plaza instead of the bus roadway. Keep indoor time separate.
# Jerusalem CBS, Jaffa St, OSM pedestrian area 258458445, node 2638106050.
PLAZAS = {"4170": (31.7885557, 35.2030111), "6109": (31.7885557, 35.2030111)}
DENY = {"no", "private", "use_sidepath", "customers", "delivery", "permit", "military"}
FOOT = {"path", "footway", "pedestrian", "living_street", "steps"}


def distance(p, q):
    return math.hypot(
        (p[0] - q[0]) * 111195,
        (p[1] - q[1]) * 111195 * math.cos(math.radians((p[0] + q[0]) / 2)),
    )


def cell(point):
    return int(point[0] * 1900), int(point[1] * 1600)


def blocked(tags):
    return (
        tags.get("foot", tags.get("access")) in DENY
        or "foot:conditional" in tags
        or "access:conditional" in tags
        or tags.get("locked") == "yes"
        or tags.get("barrier")
        in ("wall", "fence", "retaining_wall", "block", "hedge", "turnstile")
    )


def graph(filename):
    import osmium

    source = osmium.FileProcessor(
        filename, osmium.osm.NODE | osmium.osm.WAY
    ).with_locations()
    coords = {}
    links = defaultdict(list)
    avoid = set()
    for item in source.with_filter(
        osmium.filter.KeyFilter("highway", "foot", "access", "barrier", "locked")
    ):
        tags = item.tags
        if item.is_node():
            if blocked(tags):
                avoid.add(item.id)
            continue
        h = tags.get("highway")
        if h not in FOOT and not (
            h in ("cycleway", "residential", "service")
            and tags.get("foot") in ("yes", "designated", "permissive")
        ):
            continue
        if (
            blocked(tags)
            or tags.get("indoor") == "yes"
            or tags.get("conveying")
            or tags.get("oneway:foot", "no") != "no"
            or tags.get("foot:forward") == "no"
            or tags.get("foot:backward") == "no"
            or tags.get("construction")
            or tags.get("crossing") == "no"
        ):
            continue
        prev = None
        for n in item.nodes:
            key = n.ref
            if key in avoid or not n.location.valid():
                prev = None
                continue
            if key not in coords:
                coords[key] = (n.lat, n.lon)
            if prev is not None and key != prev:
                length = distance(coords[prev], coords[key])
                links[prev].append((key, length, h == "steps"))
                links[key].append((prev, length, h == "steps"))
            prev = key
    return links, coords


def walk_index(stops, links, coords, with_paths=False):
    # A stop pin can be offset slightly from a sidewalk. Never create through-links
    # between nearby paths. Limit the offset at both ends and retain a warning flag.
    grid = defaultdict(list)
    for node in links:
        grid[cell(coords[node])].append(node)
    by_node = defaultdict(list)
    access = {}
    for ident, (pin, plaza) in stops.items():
        x, y = cell(pin)
        candidates = []
        for i in range(x - 1, x + 2):
            for j in range(y - 1, y + 2):
                for node in grid.get((i, j), ()):
                    d = distance(pin, coords[node])
                    if d <= 45:
                        candidates.append((d, node))
        if not candidates:
            continue
        nearest = sorted(candidates)
        access[ident] = [(d, n) for d, n in nearest[:5] if d <= nearest[0][0] + 6]
        for d, n in access[ident]:
            by_node[n].append((ident, d))
    print("Stops with an approach", len(access), flush=True)
    for ident, offsets in access.items():
        pin, plaza = stops[ident]
        best = {}
        queue = [(d, False, d > 15, n, -1) for d, n in offsets]
        heapq.heapify(queue)
        seen = set()
        previous = {}
        while queue:
            length, stairs, offset, node, parent = heapq.heappop(queue)
            if node in seen:
                continue
            seen.add(node)
            if with_paths: previous[node] = parent
            for other, extra in by_node.get(node, ()):
                if other <= ident:
                    continue
                target, indoor = stops[other]
                direct = distance(pin, target)
                if (
                    direct < 3
                    or direct > 455
                    or length + extra > 950
                    or length + extra > direct * 3 + 50
                ):
                    continue
                flags = (
                    int(stairs)
                    | (2 if (offset or extra > 15) else 0)
                    | (4 if (indoor or plaza) else 0)
                )
                pair = (math.ceil(length + extra), flags)
                if other not in best or pair < best[other][:2]:
                    best[other] = (*pair, node)
            for key, step, has_steps in links[node]:
                if key not in seen and length + step <= 950:
                    heapq.heappush(
                        queue, (length + step, stairs or has_steps, offset, key, node)
                    )
        for target, (length, flags, node) in sorted(best.items()):
            if with_paths:
                coords_path=[]
                while node!=-1:
                    coords_path.append(coords[node]);node=previous[node]
                yield ident,target,length,flags,list(reversed(coords_path))
            else:
                yield ident, target, length, flags


def build(pbf, db, output):
    with sqlite3.connect(f"file:{db}?mode=ro", uri=True) as d:
        stops = {
            row[0]: (PLAZAS.get(row[1], row[2:]), row[1] in PLAZAS)
            for row in d.execute(
                "SELECT id,code,lat,lon FROM stops WHERE EXISTS(SELECT 1 FROM visits WHERE stop=stops.id) ORDER BY id"
            )
        }
    with open(db, "rb") as f:
        digest = hashlib.file_digest(f, "sha256").hexdigest()
    print("Building pedestrian graph", flush=True)
    links, coords = graph(str(pbf))
    print("Nodes", len(links), flush=True)
    with lzma.open(output, "wt", encoding="ascii") as file:
        file.write(digest + "\n")
        count = 0
        for a, b, distance_m, flags in walk_index(stops, links, coords):
            file.write(f"{a}\t{b}\t{distance_m}\t{flags}\n")
            count += 1
    print("Pairs", count, flush=True)


if __name__ == "__main__":
    build(*map(Path, sys.argv[1:]))
