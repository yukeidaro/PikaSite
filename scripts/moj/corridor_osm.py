"""Clip an ODbL Geofabrik Chubu PBF when Overpass windows cannot be acquired.

uv run --with osmium --with shapely scripts/moj/corridor_osm.py PBF RETRIEVED_AT
"""
import json
import gzip
import sys
from collections import defaultdict
from math import floor

import osmium
import shapely
from shapely.geometry import shape
from corridor_band import ROOT, band_for

SOURCE = "https://download.geofabrik.de/asia/japan/chubu.html"
PBF_URL = "https://download.geofabrik.de/asia/japan/chubu-latest.osm.pbf"
FACILITY = {"yard", "depot", "works", "siding"}
LINE_KEYS = ("highway", "access", "railway", "service", "width", "bridge", "tunnel", "layer", "waterway")
HOME = {"residential", "apartments", "house", "detached", "semidetached_house", "terrace", "bungalow", "dormitory"}


def area_props(tags):
    rail = tags.get("railway")
    service = tags.get("service")
    props = {}
    if tags.get("landuse") == "railway" or rail in FACILITY or service in FACILITY and tags.get("area") == "yes":
        props.update(railwayArea=rail if rail in FACILITY else service if service in FACILITY else "railway",
                     operatorTagged="operator" in tags, nameTagged="name" in tags)
    if tags.get("amenity") == "parking" or tags.get("landuse") == "parking":
        props["amenity"] = "parking"
    if tags.get("building") not in (None, "no"):
        props["building"] = tags["building"] if tags["building"] in HOME else "yes"
    return props


def shard(id, data):
    directory = ROOT / id
    directory.mkdir(exist_ok=True)
    groups = defaultdict(list)
    railway = []
    for row in data.pop("features"):
        bounds = shape(row["geometry"]).bounds
        if "railwayArea" in row["properties"]:
            railway.append(row)
        groups[(floor((bounds[0] + bounds[2]) * 20), floor((bounds[1] + bounds[3]) * 20))].append((bounds, row))
    files = []
    for (x, y), features in sorted(groups.items()):
        file = f"{id}/{x}-{y}.json.gz"
        extents, rows = zip(*features)
        w, s, e, n = zip(*extents)
        raw = json.dumps({"type": "FeatureCollection", "features": rows}, ensure_ascii=False, separators=(",", ":"))
        (ROOT / file).write_bytes(gzip.compress(raw.encode(), compresslevel=6, mtime=0))
        files.append({"file": file, "bbox": [min(w), min(s), max(e), max(n)], "count": len(rows)})
    (ROOT / f"{id}-current.json").write_text(json.dumps({**data, "features": railway, "files": files}, separators=(",", ":")) + "\n")


def main(path, retrieved):
    regions = json.loads((ROOT / "index.json").read_text())["regions"]
    bands = [band_for(r) for r in regions]
    for band in bands:
        shapely.prepare(band)
    bounds = [band.bounds for band in bands]
    features = [[] for _ in bands]
    factory = osmium.geom.WKBFactory()
    tagged = osmium.filter.KeyFilter("highway", "railway", "waterway", "landuse", "amenity", "building")
    areas = osmium.filter.KeyFilter("railway", "landuse", "amenity", "building")
    reader = osmium.io.Reader(path)
    timestamp = reader.header().get("osmosis_replication_timestamp")
    reader.close()
    if not timestamp:
        raise ValueError("PBF header is missing the OSM replication timestamp")
    for obj in osmium.FileProcessor(path).with_locations().with_areas(areas).with_filter(tagged):
        t = obj.tags
        if obj.is_way():
            if not (t.get("highway") or t.get("waterway") or t.get("railway") == "rail"):
                continue
            props = {k: t[k] for k in LINE_KEYS if k in t}
            object_id = f"way/{obj.id}"
            nodes = [(p.lon, p.lat) for p in obj.nodes if p.location.valid()]
            if len(nodes) != len(obj.nodes) or len(nodes) < 2:
                continue
            xs, ys = zip(*nodes)
            extent = (min(xs), min(ys), max(xs), max(ys))
            selected = [i for i, (w, s, e, n) in enumerate(bounds)
                        if w <= extent[2] and e >= extent[0] and s <= extent[3] and n >= extent[1]]
            if not selected:
                continue
            geometry = shapely.geometry.LineString(nodes)
        elif obj.is_area():
            props = area_props(t)
            if not props:
                continue
            object_id = f"{'way' if obj.from_way() else 'relation'}/{obj.orig_id()}"
            try:
                geometry = shapely.from_wkb(bytes.fromhex(factory.create_multipolygon(obj)))
            except (RuntimeError, osmium.InvalidLocationError):
                continue
            if not geometry.is_valid:
                geometry = shapely.buffer(geometry, 0)
            if geometry.geom_type == "MultiPolygon" and len(geometry.geoms) == 1:
                geometry = geometry.geoms[0]
            selected = range(len(bands))
        else:
            continue
        for i in selected:
            if bands[i].intersects(geometry):
                features[i].append({"type": "Feature", "id": object_id, "properties": props,
                                    "geometry": shapely.geometry.mapping(geometry)})
    for region, rows in zip(regions, features):
        id = region["id"]
        if not rows:
            raise ValueError(f"No mapped features in {id}")
        header = {"type": "FeatureCollection", "source": SOURCE, "resource": PBF_URL, "license": "ODbL 1.0",
                  "retrievedAt": retrieved, "osmBase": timestamp, "bandM": 1000}
        print(f"{id}: {len(rows)} mapped features; {sum('railwayArea' in f['properties'] for f in rows)} railway areas", flush=True)
        shard(id, {**header, "features": rows})


if __name__ == "__main__":
    main(*sys.argv[1:])
