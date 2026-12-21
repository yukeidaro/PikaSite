"""Attach public land-use masks to the existing corridor open-land outlines."""

from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import sys
from zipfile import ZipFile

import shapely
from shapely.geometry import shape

from corridor_band import ROOT
from corridor_open import OUT, VECTOR, VZ, coordinates, merge, polygons, projector, read_json, tiles, vector_tile, write_json

MLIT = "https://nlftp.mlit.go.jp/ksj/gml"
P29 = "P29-23_GML.zip"
A55 = "A55-24_{}_GEOJSON.zip"
SCHOOL_REACH_M = 100
# The strip test uses the clipped candidate's width; these are evidence corridors, not surveyed boundaries.
BUFFERS = {"river": 12, "riverStrip": 30, "port": 20, "waterfront": 20, "workStructure": 12}


def archive_features(archive, suffixes):
    with ZipFile(archive) as source:
        for path in source.namelist():
            filename = Path(path).name
            for suffix in suffixes:
                if filename.endswith(suffix):
                    for feature in json.loads(source.read(path))["features"]:
                        if feature["geometry"]:
                            yield suffix, shape(feature["geometry"])
                    break


def mask_for(index, piece):
    return merge(g.intersection(piece) for g in index.geometries[index.query(piece, predicate="intersects")])


def same_block(piece, anchor, barriers):
    return piece.intersects(anchor) or not barriers.query(shapely.shortest_line(piece, anchor), predicate="intersects").size


def school_evidence(points, grounds, schools, buildings):
    inferred = []
    for point in points:
        if grounds.query(point, predicate="dwithin", distance=12).size:
            continue
        nearby = buildings.query(point, predicate="dwithin", distance=20)
        building = min((buildings.geometries[i] for i in nearby), key=point.distance, default=None)
        inferred.append((building if building is not None else point, SCHOOL_REACH_M if building is not None else 45))
    inferred.extend((g, SCHOOL_REACH_M) for g in schools if not grounds.query(g, predicate="intersects").size)
    return inferred


def screen_region(region, meta, cache, schools, a55, reviewed):
    city = region["id"]
    path = OUT / meta["file"]
    data = read_json(path)
    project, unproject = projector(region)
    band = project(shape(data["coverage"]))
    coverage = band.buffer(120)
    shapely.prepare(coverage)
    patches = [project(shapely.make_valid(shape(feature["geometry"]))) for feature in data["features"]]
    osm = read_json(cache / f"{city}-osm.json.gz")
    layers = defaultdict(list)
    for row in osm["features"]:
        kinds = row["properties"].get("screening", [])
        if not kinds:
            continue
        g = project(shapely.make_valid(shape(row["geometry"])))
        if not coverage.intersects(g):
            continue
        for kind in kinds:
            key = "waterfront" if kind == "water" else kind
            if key == "waterfront" or key in BUFFERS and g.area == 0:
                g_mask = g.buffer(BUFFERS[key], quad_segs=8)
            else:
                g_mask = g
            layers[key].append(g_mask)
    for suffix, geometry in a55:
        g = project(shapely.make_valid(geometry))
        if coverage.intersects(g):
            layers["readjustment" if suffix == "_tochiku.geojson" else "park"].append(g)
    for row in reviewed:
        g = project(shape(row["geometry"]))
        if coverage.intersects(g):
            layers["workStructure"].append(g)
    keys = sorted({key for piece in patches for key in tiles(unproject(piece.buffer(20)), VZ)})
    print(city, f"reading water polygons from {len(keys)} GSI tiles", flush=True)
    with ThreadPoolExecutor(max_workers=8) as pool:
        water_tiles = list(pool.map(lambda key: vector_tile(cache, key, ("waterarea",))[1], keys))
    for tile in water_tiles:
        layers["waterfront"].extend(project(g).buffer(20, quad_segs=8) for g in tile["waterarea"])
    gsi = [project(shape(feature["geometry"])) for tile in meta["buildings"]["tiles"]
           for feature in read_json(OUT / tile["file"])["features"]]
    points = layers.pop("schoolPoint", []) + [project(g) for _, g in schools if coverage.intersects(project(g))]
    grounds = shapely.STRtree(layers.get("school", []))
    anchors = school_evidence(points, grounds, layers.pop("schoolBuilding", []),
                              shapely.STRtree([g for g in gsi if g.area >= 40]))
    anchor_index = shapely.STRtree([g for g, _ in anchors])
    barriers = shapely.STRtree(layers.pop("blockRoad", []))
    layers["gsiStructure"] = [g.buffer(12, quad_segs=6) for g in gsi if g.area >= 60]
    indexes = {key: shapely.STRtree(items) for key, items in layers.items()}
    masks, counts = [], Counter()
    for patch, (feature, piece) in enumerate(zip(data["features"], patches, strict=True)):
        inferred = []
        for i in anchor_index.query(piece, predicate="dwithin", distance=SCHOOL_REACH_M):
            anchor, reach = anchors[i]
            if piece.distance(anchor) <= reach and same_block(piece, anchor, barriers):
                inferred.append(anchor.buffer(reach, quad_segs=8))
        matches = {key: mask_for(index, piece) for key, index in indexes.items()}
        matches["likelySchool"] = merge(g.intersection(piece) for g in inferred)
        # A nearby existing building is only a construction signal within a mapped work site.
        construction = piece if feature["properties"]["type"] == "construction" else matches.get("construction")
        if construction is not None:
            matches["gsiStructure"] = matches["gsiStructure"].intersection(construction)
        else:
            del matches["gsiStructure"]
        for key, geometry in sorted(matches.items()):
            if geometry.area > 1:
                masks.append({"type": "Feature", "properties": {"patch": patch, "kind": key},
                              "geometry": coordinates(unproject(merge(polygons(geometry))))})
                counts[key] += 1
    data["screening"] = {"type": "FeatureCollection", "features": masks}
    districts = [merge([g.intersection(band)]) for g in layers["readjustment"]]
    data["readjustmentAreas"] = {"type": "FeatureCollection", "features": [
        {"type": "Feature", "properties": {}, "geometry": coordinates(unproject(g))}
        for g in districts if g.area > 1
    ]}
    print(city, f"{len(data['features'])} base outlines; intersecting evidence:", dict(counts), flush=True)
    write_json(path, data)
    receipt = f"{city}-water-coverage.json.gz"
    records = [{key: tile[key] for key in ("url", "retrievedAt", "status")} for tile in water_tiles]
    write_json(OUT / receipt, records)
    return {
        "osm": {key: osm[key] for key in ("source", "resource", "license", "retrievedAt", "osmBase")},
        "water": {"source": VECTOR, "coverage": receipt, "retrievedAt": max(row["retrievedAt"] for row in records)},
    }


def main(cache):
    cache = Path(cache)
    index = read_json(OUT / "index.json")
    schools = list(archive_features(cache / P29, (".geojson",)))
    reviewed = read_json(ROOT / "aerial-obstructions.geojson")["features"]
    school_source = dict(source=f"{MLIT}/datalist/KsjTmplt-P29-2023.html",
                         resource=f"{MLIT}/data/P29/P29-23/{P29}", retrievedAt=(cache / "P29.retrieved").read_text().strip(),
                         license="CC BY 4.0", vintage="FY2023")
    for region in read_json(ROOT / "index.json")["regions"]:
        city = region["id"]
        code = "23000" if city == "nagoya" else "22000"
        filename = A55.format(code)
        a55 = list(archive_features(cache / filename, ("_kouen.geojson", "_tochiku.geojson")))
        meta = index["regions"][city]
        meta["screening"] = {
            **screen_region(region, meta, cache, schools, a55, reviewed), "schools": school_source,
            "planning": dict(source=f"{MLIT}/datalist/KsjTmplt-A55-2024.html",
                             resource=f"{MLIT}/data/A55/A55-24/{filename}",
                             retrievedAt=(cache / f"{code}.retrieved").read_text().strip(), license="CC BY 4.0", vintage="FY2024"),
        }
    write_json(OUT / "index.json", index)


if __name__ == "__main__":
    main(*sys.argv[1:])
