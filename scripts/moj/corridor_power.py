"""Bundle public power and mapped grounds from a dated Geofabrik Chubu PBF."""

from math import ceil, floor
import re
import sys

import osmium
import shapely
from shapely.geometry import LineString, Point, box

from corridor_open import ROOT, coordinates, projector, read_json, write_json

DC = ("telecom", "building", "man_made", "industrial")
STATUSES = ("construction", "proposed", "disused", "abandoned")
TRACTION = re.compile(r"鉄道|鐵道|鉄電|電鉄|メトロ|railway|railroad|rail traction|shinkansen|(?:^|[^a-z])jr(?:[^a-z]|$)", re.I)
FREIGHT = re.compile(r"貨物鉄道|(?:^|[^a-z])jr\s*貨物|freight", re.I)
OTHER_STATIONS = {"industrial", "generation", "converter", "compensation"}
TAGS = [("power", p) for p in ("substation", "line", "minor_line")]
TAGS += [(key, "data_center") for key in DC]
TAGS += [("leisure", "pitch"), ("sport", "baseball"), ("railway", "yard"), ("landuse", "railway")]


def properties(tags):
    power, substation = tags.get("power"), tags.get("substation")
    if power == "substation":
        rail = substation == "traction" or TRACTION.search(" ".join(tags.get(k, "") for k in ("name", "operator", "operator:en")))
        kind = "traction" if rail else "other" if substation in OTHER_STATIONS else "grid"
        return {"power": power, "substationKind": kind, **({"voltage": tags["voltage"]} if tags.get("voltage") else {})}
    if power in {"line", "minor_line"} and tags.get("voltage"):
        return {"power": power, "voltage": tags["voltage"]}
    dc = {key: "data_center" for key in DC if tags.get(key) == "data_center"}
    if dc:
        for status in STATUSES:
            if tags.get(status) in {"yes", "data_center"}:
                dc[status] = tags[status]
            for key in DC:
                if tags.get(f"{status}:{key}") == "data_center":
                    dc[f"{status}:{key}"] = "data_center"
        for key in ("opening_date", "start_date"):
            if re.fullmatch(r"\d{4}(-\d\d(-\d\d)?)?", tags.get(key, "")):
                dc[key] = tags[key]
        return dc
    return {}


def land_kind(tags):
    if tags.get("leisure") == "pitch" or "baseball" in tags.get("sport", "").split(";"):
        return "park"
    if (tags.get("railway") == "yard" or tags.get("landuse") == "railway") and FREIGHT.search(tags.get("operator", "")):
        return "freight"
    return None


def main(path, resource, retrieved):
    reader = osmium.io.Reader(path)
    snapshot = reader.header().get("osmosis_replication_timestamp")
    reader.close()
    if not snapshot or not resource.startswith("https://download.geofabrik.de/"):
        raise ValueError("Expected a dated Geofabrik resource and an OSM replication timestamp")
    regions = read_json(ROOT / "index.json")["regions"]
    extents, power, land = {}, {}, {}
    for region in regions:
        city = region["id"]
        project, unproject = projector(region)
        tracks = shapely.from_geojson((ROOT / f"{city}.geojson").read_text())
        # Six kilometres beyond the track envelope: the one kilometre band plus context for nearest assets.
        w, s, e, n = unproject(project(tracks).envelope.buffer(6000)).bounds
        extents[city] = box(floor(w * 1e6) / 1e6, floor(s * 1e6) / 1e6, ceil(e * 1e6) / 1e6, ceil(n * 1e6) / 1e6)
        power[city], land[city] = {}, {}
    factory = osmium.geom.WKBFactory()
    filters = osmium.filter.TagFilter(*TAGS)
    for obj in osmium.FileProcessor(path).with_locations().with_areas(osmium.filter.TagFilter(*TAGS)).with_filter(filters):
        tags = obj.tags
        props, kind = properties(tags), land_kind(tags)
        if not (props or kind):
            continue
        if obj.is_node():
            geometry, id = Point(obj.location.lon, obj.location.lat), f"node/{obj.id}"
        elif obj.is_way():
            nodes = [(p.lon, p.lat) for p in obj.nodes if p.location.valid()]
            if len(nodes) != len(obj.nodes) or len(nodes) < 2:
                continue
            geometry, id = LineString(nodes), f"way/{obj.id}"
        elif obj.is_area():
            geometry = shapely.from_wkb(bytes.fromhex(factory.create_multipolygon(obj)))
            if len(geometry.geoms) == 1:
                geometry = geometry.geoms[0]
            id = f"{'way' if obj.from_way() else 'relation'}/{obj.orig_id()}"
        else:
            continue
        for city, extent in extents.items():
            if not extent.intersects(geometry):
                continue
            feature = {"type": "Feature", "id": id, "geometry": coordinates(geometry)}
            if props and (id not in power[city] or obj.is_area()) and (not obj.is_area() or props.get("power") not in {"line", "minor_line"}):
                power[city][id] = {**feature, "properties": props}
            if kind and (id not in land[city] or obj.is_area()):
                land[city][id] = {**feature, "properties": {"kind": kind}}
    for city, extent in extents.items():
        header = {"type": "FeatureCollection", "bbox": extent.bounds, "source": "https://www.openstreetmap.org/copyright",
                  "resource": resource, "retrievedAt": retrieved, "osmBase": snapshot, "license": "ODbL 1.0"}
        counts = dict(grid=0, traction=0, other=0, lines=0, dataCenters=0)
        for row in power[city].values():
            tags = row["properties"]
            counts[tags.get("substationKind") or ("lines" if "power" in tags else "dataCenters")] += 1
        if not counts["grid"] or not counts["lines"]:
            raise ValueError(f"{city}: missing grid substations or voltage-tagged lines")
        write_json(ROOT / f"{city}-power.geojson.gz", {**header, "counts": counts, "features": list(power[city].values())})
        write_json(ROOT / f"{city}-mapped-use.geojson.gz", {**header, "features": list(land[city].values())})
        print(city, counts, f"{len(land[city])} mapped grounds/yards", snapshot, flush=True)


if __name__ == "__main__":
    main(*sys.argv[1:])
