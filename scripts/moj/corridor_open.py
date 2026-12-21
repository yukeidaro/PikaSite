"""Build on-demand open-land data from A55, OSM and GSI; see docs/DATA.md."""

import base64
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from functools import lru_cache
import gzip
from io import BytesIO
import json
from math import asinh, atan, cos, floor, pi, radians, sinh, tan
from pathlib import Path
import sys
from threading import get_ident
from time import sleep

import mapbox_vector_tile
import numpy as np
from PIL import Image, ImageFilter
import requests
import shapely
from shapely.geometry import box, mapping, MultiPolygon, shape

from corridor_band import ROOT, band_for
from corridor_osm import TRACK

GSI = "https://cyberjapandata.gsi.go.jp/xyz"
VECTOR = "https://github.com/gsi-cyberjapan/gsimaps-vector-experiment"
PHOTO = "https://maps.gsi.go.jp/development/ichiran.html#seamlessphoto"
TERMS = "https://www.gsi.go.jp/kikakuchousei/kikakuchousei40182.html"
ATTRIBUTION = "国土地理院ベクトルタイル提供実験 (加工) / GSI Vector Tile Experiment (adapted)"
DATA = ROOT.parent
OUT = ROOT / "open"
VZ, PZ, STEP = 16, 18, 6
GRID = .05  # metric overlay precision; finer than either source
AREA, RADIUS = 1000, 10
LARGE_BUILDING_M2, ATTACHED_PARKING_M = 3000, 30
LAND_TYPES = ("parking", "brownfield", "greenfield", "construction", "grass", "farmland")
WIDTHS = {"motorway": 30, "motorway_link": 20, "trunk": 24, "trunk_link": 16, "primary": 20,
          "secondary": 16, "tertiary": 12, "service": 6, "track": 4, "path": 3, "footway": 3,
          "cycleway": 3, "steps": 3, "pedestrian": 5}


def stamp():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def tile_xy(lon, lat, z):
    return (lon + 180) / 360 * 2**z, (1 - asinh(tan(radians(lat))) / pi) / 2 * 2**z


def lon_lat(x, y, z):
    return x / 2**z * 360 - 180, atan(sinh(pi * (1 - 2 * y / 2**z))) * 180 / pi


def tiles(geometry, z):
    w, s, e, n = geometry.bounds
    x0, y0 = tile_xy(w, n, z)
    x1, y1 = tile_xy(e, s, z)
    for x in range(floor(x0), floor(x1) + 1):
        for y in range(floor(y0), floor(y1) + 1):
            if geometry.intersects(tile_box(z, x, y)):
                yield x, y


def tile_box(z, x, y):
    w, s = lon_lat(x, y + 1, z)
    e, n = lon_lat(x + 1, y, z)
    return box(w, s, e, n)


def write_json(path, value):
    body = json.dumps(value, separators=(",", ":"), ensure_ascii=False).encode() + b"\n"
    write_bytes(path, gzip.compress(body, compresslevel=6, mtime=0) if path.suffix == ".gz" else body)


def write_bytes(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f".{path.name}.{get_ident()}.tmp")
    temporary.write_bytes(content)
    temporary.replace(path)


def read_json(path):
    if path.suffix == ".gz":
        with gzip.open(path, "rt") as stream:
            return json.load(stream)
    return json.loads(path.read_text())


def download(cache, key, url, allow_404=False):
    path = cache / key
    details = path.with_suffix(path.suffix + ".json")
    if details.is_file():
        record = read_json(details)
        if record["status"] == 404 or path.is_file():
            return path, record
    for attempt in range(4):
        try:
            response = requests.get(url, timeout=25, headers={"User-Agent": "PikaSite public data preparation"})
            if not (allow_404 and response.status_code == 404):
                response.raise_for_status()
            record = dict(url=url, status=response.status_code, retrievedAt=stamp())
            if response.ok:
                write_bytes(path, response.content)
            write_json(details, record)
            return path, record
        except requests.RequestException:
            if attempt == 3:
                raise
            sleep(1 + attempt * 2)


def polygons(geometry):
    if geometry.geom_type == "Polygon" and not geometry.is_empty:
        yield geometry
    elif geometry.geom_type in {"GeometryCollection", "MultiPolygon"}:
        for part in geometry.geoms:
            yield from polygons(part)


def polygonal(geometry):
    # A precision overlay can contain collapsed linework alongside its area result.
    if geometry.geom_type in {"Polygon", "MultiPolygon"}:
        return geometry
    return MultiPolygon(list(polygons(geometry)))


def merge(geometries):
    return polygonal(shapely.union_all([part for g in geometries for part in polygons(g)], grid_size=GRID))


def coordinates(geometry):
    return mapping(shapely.set_precision(geometry, 1e-8))


def projector(region):
    lon, lat = region["center"]
    mx, my = 111195 * cos(radians(lat)), 111195

    def project(g):
        return shapely.transform(g, lambda x, y: ((x - lon) * mx, (y - lat) * my), interleaved=False)

    def unproject(g):
        return shapely.transform(g, lambda x, y: (x / mx + lon, y / my + lat), interleaved=False)

    return project, unproject


def vector_tile(cache, key, layers=("building", "waterarea")):
    x, y = key
    path, record = download(cache, f"vector/{VZ}/{x}/{y}.pbf", f"{GSI}/experimental_bvmap/{VZ}/{x}/{y}.pbf")
    decoded = mapbox_vector_tile.decode(path.read_bytes(), default_options={"y_coord_down": True})
    bounds = tile_box(VZ, x, y)
    for layer in layers:
        data = decoded.get(layer)
        rows = []
        for entry in data["features"] if data else []:
            g = shape(entry["geometry"])
            if g.geom_type not in {"Polygon", "MultiPolygon"}:
                continue
            extent = data["extent"]
            def unproject(xx, yy):
                return (x + xx / extent) / 2**VZ * 360 - 180, np.degrees(np.arctan(np.sinh(pi * (1 - 2 * (y + yy / extent) / 2**VZ))))
            g = shapely.transform(g, unproject, interleaved=False)
            rows.extend(polygons(shapely.intersection(shapely.make_valid(g), bounds)))
        record[layer] = rows
    return key, record


def masks(rows, project, region):
    buildings, obstacles, tracks = [], [], []
    rail, types = [], defaultdict(list)
    named = read_json(ROOT / f"{region}.geojson")["features"]
    tracks.extend(project(shape(f["geometry"])) for f in named)
    for row in rows:
        original = shape(row["geometry"])
        g = project(shapely.make_valid(original))
        if original.geom_type in {"Polygon", "MultiPolygon"} and g.geom_type == "GeometryCollection":
            g = merge([g])
        if g.is_empty:
            continue
        p = row["properties"]
        if "building" in p:
            buildings.append(g)
        if p.get("railway") in TRACK:
            tracks.append(g)
        if p.get("highway") and g.geom_type in {"LineString", "MultiLineString"}:
            obstacles.append(g.buffer(WIDTHS.get(p["highway"], 10) / 2, quad_segs=4))
        if p.get("waterway") and g.geom_type in {"LineString", "MultiLineString"}:
            obstacles.append(g.buffer(5, quad_segs=4))
        if p.get("waterArea") or p.get("roadArea"):
            obstacles.append(g)
        if p.get("railwayArea"):
            rail.append((g, {"id": row["id"], **{k: p[k] for k in ("railwayArea", "operatorTagged", "nameTagged")}}))
        if not p.get("roadArea") and not p.get("waterArea"):
            tag = "parking" if p.get("amenity") == "parking" else p.get("landuse")
            if tag:
                types["grass" if tag == "meadow" else tag].append(g)
    # Use a geometry index for footprint/road subtraction, not a regional union of all barriers.
    footprints = shapely.STRtree(buildings)
    track = merge(line.buffer(6, quad_segs=4) for line in tracks)
    # Close narrow parallel-track gaps; avoid suggesting intervening ballast or platforms.
    track_envelope = track.buffer(18, quad_segs=6).buffer(-18, quad_segs=6).union(track)
    return footprints, obstacles, track, track_envelope, rail, {k: merge(v) for k, v in types.items()}


def completeness(samples, coverage, footprints, project, band):
    results = []
    for x, y in samples:
        gsi = coverage[(x, y)]["building"]
        inside = project(tile_box(VZ, x, y)).intersection(band)
        osm = merge(footprints.geometries[footprints.query(inside, predicate="intersects")])
        footprints_m2, overlap_m2, matched, count = 0, 0, 0, 0
        for f in gsi:
            part = project(f).intersection(inside)
            if part.area < 1:
                continue
            overlap = osm.intersection(part).area
            footprints_m2 += part.area
            overlap_m2 += overlap
            count += 1
            matched += overlap >= .5 * part.area
        results.append(dict(x=x, y=y, fragments=count, matched=matched,
                            footprintM2=round(footprints_m2, 2), overlapM2=round(overlap_m2, 2)))
    return results


def zoning_for(region, project, band, zoning):
    eligible, residential = [], []
    for code in zoning["regions"][region]:
        for f in read_json(DATA / "planning" / f"{code}.json")["features"]:
            if f["properties"]["t"] != "youto" or f["properties"].get("YoutoCode") not in range(1, 14):
                continue
            g = project(shapely.make_valid(shape(f["geometry"])))
            if g.intersects(band):
                (eligible if f["properties"]["YoutoCode"] >= 9 else residential).append(g)
    return shapely.difference(merge(eligible), merge(residential), grid_size=GRID).intersection(band)


def open_parts(geometry):
    for component in polygons(geometry):
        if component.area < AREA:
            continue
        # Opening keeps the 20 m core and removes links/tongues too narrow for a site.
        for core in polygons(component.buffer(-RADIUS, quad_segs=6)):
            restored = core.buffer(RADIUS, quad_segs=6)
            within = shapely.intersection(component, restored, grid_size=GRID)
            yield from (p for p in polygons(within) if p.area >= AREA and not p.buffer(-RADIUS).is_empty)


def cut_open(source, rails, index, types):
    for component in polygons(shapely.difference(polygonal(source), polygonal(rails), grid_size=GRID)):
        if component.area < AREA:
            continue
        blocked = merge(index.geometries[index.query(component, predicate="intersects")])
        clear = polygonal(shapely.difference(component, blocked, grid_size=GRID))
        for tag in (*LAND_TYPES, "plain"):
            if clear.area < AREA:
                break
            if tag == "plain":
                typed = clear
            elif tag in types and types[tag].intersects(clear):
                typed = polygonal(shapely.intersection(clear, types[tag], grid_size=GRID))
                clear = polygonal(shapely.difference(clear, typed, grid_size=GRID))
            else:
                continue
            yield from ((piece, tag) for piece in open_parts(typed))


def open_sources(eligible, band, track, envelope, railway):
    yield shapely.difference(eligible, merge(g for g, _ in railway), grid_size=GRID), None, envelope
    for geometry, label in railway:
        barrier = track if label["railwayArea"] in {"yard", "depot"} else envelope
        yield geometry.intersection(band), label, barrier


def generate_land(region, band_wgs, coverage, zoning, cache):
    city = region["id"]
    project, unproject = projector(region)
    band = project(band_wgs)
    osm = read_json(cache / f"{city}-osm.json.gz")
    footprints, obstacles, track, rail_envelope, rail, types = masks(osm["features"], project, city)
    center = tuple(int(v) for v in tile_xy(*region["center"], VZ))
    reference = sorted((xy for xy in coverage if (tile := tile_box(VZ, *xy)).intersection(band_wgs).area >= tile.area * .2),
                       key=lambda xy: ((xy[0] - center[0]) ** 2 + (xy[1] - center[1]) ** 2, xy))
    sample = completeness([reference[i] for i in (0, 2, len(reference)//3, len(reference)*2//3, len(reference)-1)], coverage, footprints, project, band)
    print(city, "reference samples:", sample, flush=True)
    vector_records = []
    clipping = band.buffer(25)
    for (x, y), record in sorted(coverage.items()):
        building_output = []
        for f in record["building"]:
            clipped = project(f).intersection(clipping)
            for part in polygons(clipped):
                if part.area > .05:
                    building_output.append({"type": "Feature", "geometry": coordinates(unproject(part)), "properties": {}})
                    obstacles.append(part.buffer(3, quad_segs=4))
        file = f"buildings/{city}/{x}-{y}.geojson.gz"
        write_json(OUT / file, {"type": "FeatureCollection", "features": building_output})
        for f in record["waterarea"]:
            obstacles.append(project(f))
        vector_records.append({"file": file, "count": len(building_output),
                               **{k: record[k] for k in ("url", "status", "retrievedAt")}})
    obstacles.extend(f.buffer(3, quad_segs=4) for f in footprints.geometries)
    index = shapely.STRtree(obstacles)
    eligible = zoning_for(city, project, band, zoning)
    patches = []
    for source, primary, rails in open_sources(eligible, band, track, rail_envelope, rail):
        patches.extend((unproject(piece), tag, primary) for piece, tag in cut_open(source, rails, index, types))
    return patches, dict(
        buildings=dict(source=VECTOR, terms=TERMS, attribution=ATTRIBUTION, zoom=VZ, samples=sample, tiles=vector_records),
        osm={k: osm[k] for k in ("source", "resource", "license", "retrievedAt", "osmBase")},
    )


def get_photo(cache, existing, xy, bundle=False):
    x, y = xy
    key = f"seamlessphoto/{PZ}/{x}/{y}"
    record = existing.get(key)
    if record and (record["status"] == 404 or record.get("path") and (DATA / record["path"]).is_file()):
        return xy, record
    path, record = download(cache, f"{key}.jpg", f"{GSI}/{key}.jpg", allow_404=True)
    if record["status"] == 200:
        path_out = f"corridor/open/{key}.jpg"
        if bundle:
            target = DATA / path_out
            write_bytes(target, path.read_bytes())
        record["path"] = path_out
    return xy, record


def classify_photo(image):
    image = image.convert("RGB")
    rgb = np.asarray(image, dtype=np.int16)
    r, g, b = rgb.transpose((2, 0, 1))
    avg = rgb.mean(axis=2)
    spread = rgb.max(axis=2) - rgb.min(axis=2)
    lo = np.pad(avg, 1, mode="edge")
    neighbors = np.stack([lo[dy:dy+256, dx:dx+256] for dy in range(3) for dx in range(3)])
    texture = neighbors.max(0) - neighbors.min(0)
    green = (g >= r + 8) & (g >= b + 8)
    soil = (r >= g + 5) & (g >= b + 8) & (avg >= 65)
    neutral = spread <= 25
    asphalt = neutral & (avg >= 45) & (avg < 165)
    roof = (avg >= 165) & (spread <= 45) & (texture <= 32)
    gravel = (spread <= 35) & (avg >= 105) & (avg < 190) & (texture >= 10) & (texture < 48)
    gravel &= box_share(gravel, 4) >= .50
    blobs = small_blobs(image.convert("L"))
    vehicles = blobs & (box_share(asphalt & ~gravel, 7) >= .45)
    # Use the surroundings of a blob, not the colour of the object itself.
    ground = (r > b + 7) & ~green & (avg >= 65) & (avg < 205)
    blurred = image.convert("L").filter(ImageFilter.BoxBlur(1))
    objects = small_blobs(blurred, (r - b < 15, green))
    clutter = objects & ~vehicles & (box_share(ground, 8) >= .35)
    classes = np.select([green, soil, vehicles, gravel, asphalt, roof], [1, 2, 8, 7, 3, 4], default=5).astype(np.uint8)
    return classes | (clutter.astype(np.uint8) << 4)


def box_share(mask, radius):
    return np.asarray(Image.fromarray(mask.astype(np.uint8) * 255).filter(ImageFilter.BoxBlur(radius))) / 255


def small_blobs(luminance, material_colors=None):
    material = material_colors is not None
    value = np.asarray(luminance, dtype=np.int16)
    delta = value - np.asarray(luminance.filter(ImageFilter.BoxBlur(6 if material else 5)))
    near = np.zeros(delta.shape, dtype=bool)
    axes = [(0, 6), (3, 5), (5, 3), (6, 0), (5, -3), (3, -5)] if material else [
        (0, 5), (2, 5), (4, 4), (5, 2), (5, 0), (5, -2), (4, -4), (2, -5)]
    for sign in (1, -1):
        detail = (sign * delta) >= 23
        core = detail & (box_share(detail, 1) >= .44)
        # Repeated compact contrast patches are a hint; long markings, edges and single pixels are not.
        compact = core & (box_share(detail, 4) <= (.60 if material else .52)) & (box_share(detail, 9) <= (.20 if material else .16))
        if material_colors is None:
            for dy, dx in axes:
                compact &= ~(np.roll(detail, (dy, dx), axis=(0, 1)) & np.roll(detail, (-dy, -dx), axis=(0, 1)))
        else:
            padded = np.pad(detail, 6, mode="edge")
            h, w = detail.shape
            for dy, dx in axes:
                compact &= ~(padded[6 + dy:6 + dy + h, 6 + dx:6 + dx + w] &
                             padded[6 - dy:6 - dy + h, 6 - dx:6 - dx + w])
            neutral, green = material_colors
            compact &= (neutral | (value > 145 if sign > 0 else value < 78)) & ~green
        near |= np.asarray(Image.fromarray(compact.astype(np.uint8)).filter(ImageFilter.MaxFilter(7))) != 0
    if not material:
        near[:6, :] = near[-6:, :] = near[:, :6] = near[:, -6:] = False
    return near


def large_building_buffers(region, patches, vector_records):
    city = region["id"]
    project, unproject = projector(region)
    near_sites = shapely.STRtree([project(g) for g, _, _ in patches])
    osm_cells = read_json(ROOT / f"{city}-current.json")["files"]
    gsi_full, gsi_seams = [], []
    for record in vector_records:
        x, y = map(int, Path(record["file"]).name.split(".")[0].split("-"))
        edge = tile_box(VZ, x, y).boundary
        for f in read_json(OUT / record["file"])["features"]:
            outline = shape(f["geometry"])
            if outline.distance(edge) < 2e-8:
                gsi_seams.append(project(outline))
            elif (building := project(outline)).area >= LARGE_BUILDING_M2:
                gsi_full.append(building)
    gsi_full.extend(g for g in polygons(merge(gsi_seams)) if g.area >= LARGE_BUILDING_M2)
    osm = (project(g) for cell in osm_cells for f in read_json(ROOT / cell["file"])["features"]
           if f["properties"].get("building") for g in polygons(shapely.make_valid(shape(f["geometry"]))))
    def near(geometries):
        for g in geometries:
            if g.area >= LARGE_BUILDING_M2 and near_sites.query(g, predicate="dwithin", distance=ATTACHED_PARKING_M).size:
                yield g.buffer(ATTACHED_PARKING_M, quad_segs=12)
    shapes = [*near(gsi_full), *near(osm)]
    print(f"{city}: {len(shapes)} large-building buffers near open land", flush=True)
    return {"type": "FeatureCollection", "features": [
        {"type": "Feature", "geometry": coordinates(unproject(g)), "properties": {}}
        for g in polygons(merge(shapes))
    ]}


def photo_samples(patches, records):
    @lru_cache(maxsize=120)
    def classes(x, y):
        record = records.get((x, y))
        if not record or "path" not in record:
            return None
        with Image.open(DATA / record["path"]) as image:
            return classify_photo(image)

    for g, tag, rail in patches:
        def pixels(lon, lat):
            n = 256 * 2**PZ
            return (lon + 180) / 360 * n, (1 - np.arcsinh(np.tan(np.radians(lat))) / pi) / 2 * n
        projected = shapely.transform(g, pixels, interleaved=False)
        w, n, e, s = projected.bounds
        x0, y0 = floor(w / STEP) * STEP, floor(n / STEP) * STEP
        xx, yy = np.meshgrid(np.arange(x0, e, STEP, dtype=np.int64), np.arange(y0, s, STEP, dtype=np.int64))
        inside = shapely.contains_xy(projected, xx + .5, yy + .5)
        values = np.zeros(xx.shape, dtype=np.uint8)
        values[inside] = 6  # No imagery is distinct from a pixel in the "other" class.
        keys = set(zip(xx[inside] // 256, yy[inside] // 256))
        for x, y in keys:
            array = classes(x, y)
            if array is not None:
                mask = inside & (xx // 256 == x) & (yy // 256 == y)
                values[mask] = array[yy[mask] % 256, xx[mask] % 256]
        yield {"type": "Feature", "geometry": coordinates(g), "properties": {
            "type": tag, "rail": rail, "grid": [x0, y0, xx.shape[1], base64.b64encode(values.tobytes()).decode()],
        }}


def main(cache):
    cache = Path(cache)
    regions = read_json(ROOT / "index.json")["regions"]
    zoning = read_json(ROOT / "zoning.json")
    photos = {**read_json(DATA / "tile-manifest.json")["tiles"], **read_json(ROOT / "photos.json")["tiles"]}
    manifest = dict(photo=dict(source=PHOTO, zoom=PZ, stepPx=STEP, terms=TERMS), regions={})
    with ThreadPoolExecutor(max_workers=12) as pool:
        for region in regions:
            city = region["id"]
            band = band_for(region)
            if not (cache / f"{city}-osm.json.gz").is_file():
                raise ValueError(f"Missing OSM extract for {city}")
            vector_bounds = shapely.buffer(band, .0004)
            gsi = dict(pool.map(lambda key: vector_tile(cache, key), tiles(vector_bounds, VZ)))
            print(f"{city}: {len(gsi)} GSI vector tiles", flush=True)
            patches, meta = generate_land(region, band, gsi, zoning, cache)
            keys = sorted({tile for g, _, _ in patches for tile in tiles(g, PZ)})
            print(f"{city}: {len(patches)} open pieces across {len(keys)} aerial tiles", flush=True)
            aerial = dict(pool.map(lambda xy: get_photo(cache, photos, xy, bundle=True), keys))
            file = f"{city}.geojson.gz"
            photo_tiles = {f"{x}/{y}": row for (x, y), row in aerial.items() if row.get("path")}
            write_json(OUT / file, {"type": "FeatureCollection", "features": list(photo_samples(patches, aerial)),
                                     "coverage": mapping(band), "photos": photo_tiles,
                                     "largeBuildingBuffers": large_building_buffers(region, patches, meta["buildings"]["tiles"])})
            ledger = f"{city}-photo-coverage.json.gz"
            write_json(OUT / ledger, list(aerial.values()))
            statuses = Counter(record["status"] for record in aerial.values())
            dates = sorted({record["retrievedAt"] for record in aerial.values()})
            manifest["regions"][city] = {**meta, "file": file, "photoStatus": dict(statuses), "photoDates": [dates[0], dates[-1]],
                                         "photoCoverage": ledger}
    write_json(OUT / "index.json", manifest)


def refresh_evidence():
    """Recompute derived evidence from the published outlines, buildings and aerial tiles."""
    manifest = read_json(OUT / "index.json")["regions"]
    for region in read_json(ROOT / "index.json")["regions"]:
        meta = manifest[region["id"]]
        path = OUT / meta["file"]
        data = read_json(path)
        patches = [(shape(f["geometry"]), f["properties"]["type"], f["properties"]["rail"]) for f in data["features"]]
        photos = {tuple(map(int, key.split("/"))): record for key, record in data["photos"].items()}
        for feature, sample in zip(data["features"], photo_samples(patches, photos), strict=True):
            feature["properties"]["grid"] = sample["properties"]["grid"]
        data["largeBuildingBuffers"] = large_building_buffers(region, patches, meta["buildings"]["tiles"])
        write_json(path, data)


if __name__ == "__main__":
    if sys.argv[1:] == ["--refresh-evidence"]:
        refresh_evidence()
    else:
        main(*sys.argv[1:])
