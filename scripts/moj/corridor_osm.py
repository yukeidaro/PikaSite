"""Clip an ODbL Geofabrik Chubu PBF when Overpass windows cannot be acquired.

uv run --with osmium --with shapely scripts/moj/corridor_osm.py PBF RETRIEVED_AT
"""
import json
import gzip
import sys
from collections import defaultdict
from math import floor
from pathlib import Path

import osmium
import shapely
from shapely.geometry import shape
from corridor_band import ROOT, band_for
from corridor_tags import SCREEN_KEYS, screening_tags

SOURCE = "https://download.geofabrik.de/asia/japan/chubu.html"
PBF_URL = "https://download.geofabrik.de/asia/japan/chubu-latest.osm.pbf"
FACILITY = {"yard", "depot", "works", "siding"}
LINE_KEYS = ("highway", "access", "railway", "service", "width", "bridge", "tunnel", "layer", "waterway")
HOME = {"residential", "apartments", "house", "detached", "semidetached_house", "terrace", "bungalow", "dormitory"}
TRACK = {"rail", "light_rail", "subway", "tram", "narrow_gauge", "monorail", "funicular"}
OPEN = {"brownfield", "greenfield", "construction", "grass", "farmland", "meadow"}
WATER = {"riverbank", "river", "canal", "stream", "dock"}


def area_props(tags, open_land=False):
    rail = tags.get("railway")
    service = tags.get("service")
    props = {}
    if tags.get("landuse") == "railway" or rail in FACILITY or service in FACILITY and tags.get("area") == "yes":
        props.update(railwayArea=rail if rail in FACILITY else service if service in FACILITY else "railway",
                     operatorTagged="operator" in tags, nameTagged="name" in tags)
    if (tags.get("amenity") == "parking" or tags.get("landuse") == "parking") and (
            not open_land or tags.get("parking") not in {"underground", "multi-storey", "rooftop", "garage", "garages", "carports"}):
        props["amenity"] = "parking"
    if tags.get("building") not in (None, "no"):
        props["building"] = tags["building"] if tags["building"] in HOME else "yes"
    if open_land:
        if tags.get("landuse") in OPEN:
            props["landuse"] = tags["landuse"]
        if tags.get("area:highway") or tags.get("area") == "yes" and tags.get("highway"):
            props["roadArea"] = True
        if tags.get("natural") == "water" or tags.get("waterway") in WATER or tags.get("landuse") in {"reservoir", "basin"}:
            props["waterArea"] = True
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


def main(path, retrieved, output=None):
    regions = json.loads((ROOT / "index.json").read_text())["regions"]
    bands = [band_for(r).buffer(.0013) if output else band_for(r) for r in regions]
    for band in bands:
        shapely.prepare(band)
    bounds = [band.bounds for band in bands]
    features = [[] for _ in bands]
    factory = osmium.geom.WKBFactory()
    area_keys = ("railway", "landuse", "amenity", "building")
    if output:
        area_keys += ("highway", "area:highway", *SCREEN_KEYS)
    tagged = osmium.filter.KeyFilter(*set((*area_keys, "highway", "waterway", "railway")))
    areas = osmium.filter.KeyFilter(*area_keys)
    reader = osmium.io.Reader(path)
    timestamp = reader.header().get("osmosis_replication_timestamp")
    reader.close()
    if not timestamp:
        raise ValueError("PBF header is missing the OSM replication timestamp")
    for obj in osmium.FileProcessor(path).with_locations().with_areas(areas).with_filter(tagged):
        t = obj.tags
        if obj.is_way():
            screening = screening_tags(t, "line") if output else []
            highway = t.get("highway") and (not output or t.get("area") != "yes")
            if not (highway or screening or t.get("waterway") or t.get("railway") in (TRACK if output else {"rail"})):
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
            screening = screening_tags(t, "area") if output else []
            props = area_props(t, open_land=bool(output))
            if not (props or screening):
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
        elif output and obj.is_node():
            screening = screening_tags(t, "point")
            if not screening or not obj.location.valid():
                continue
            geometry = shapely.geometry.Point(obj.location.lon, obj.location.lat)
            object_id, props, selected = f"node/{obj.id}", {}, range(len(bands))
        else:
            continue
        if screening:
            props["screening"] = screening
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
        if output:
            file = Path(output) / f"{id}-osm.json.gz"
            with gzip.open(file, "wt") as stream:
                json.dump({**header, "features": rows}, stream, separators=(",", ":"))
        else:
            shard(id, {**header, "features": rows})


if __name__ == "__main__":
    main(*sys.argv[1:])
