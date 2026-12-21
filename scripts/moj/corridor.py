"""Acquire AIGID public-coordinate parcels intersecting the bundled rail band.

Run from the repository root:
    uv run --with pyogrio --with pyproj --with shapely --with numpy scripts/moj/corridor.py
"""
import datetime
import json
import subprocess
import sys
import tempfile
import time
import urllib.request
import zipfile
from pathlib import Path

import pyogrio
import shapely
from pyproj import Transformer

ROOT = Path("public/data")
N03 = "https://nlftp.mlit.go.jp/ksj/gml/data/N03/N03-2025/N03-20250101_{}_GML.zip"
CKAN = "https://www.geospatial.jp/ckan/api/3/action/package_show?id=aigid-moj-"
CATALOG = "https://www.geospatial.jp/ckan/dataset/aigid-moj-"
MAX_ARCHIVE_BYTES = 60_000_000
MAX_OUTPUT_BYTES = 83_000_000


def stamp():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def request(url, method="GET"):
    return urllib.request.urlopen(urllib.request.Request(url, method=method, headers={
        "User-Agent": "PikaSite public data refresh (https://pikasite.jinai.md/)",
    }), timeout=60)


def download(url, path, limit):
    with request(url) as response, path.open("wb") as out:
        total = 0
        while chunk := response.read(1024 * 1024):
            total += len(chunk)
            if total > limit:
                raise ValueError("archive exceeds transfer limit")
            out.write(chunk)


def shapefile(path):
    with zipfile.ZipFile(path) as archive:
        name, = [name for name in archive.namelist() if name.lower().endswith(".shp")]
    return f"/vsizip/{path}/{name}"


def band_for(region):
    tracks = json.loads((ROOT / "corridor" / (region["id"] + ".geojson")).read_text())
    # Use a locally scaled metric grid; a 3 m pad covers scale variation over each extract.
    import math
    mx = math.cos(math.radians(region["center"][1])) * 111320
    my = 111000
    track = shapely.union_all([shapely.geometry.shape(f["geometry"]) for f in tracks["features"]])
    return shapely.transform(shapely.transform(track, lambda x, y: (x * mx, y * my), interleaved=False).buffer(1003),
                             lambda x, y: (x / mx, y / my), interleaved=False)


def municipalities(tmp, prefecture, band):
    archive = tmp / f"n03-{prefecture}.zip"
    if not archive.exists():
        download(N03.format(prefecture), archive, 20_000_000)
    meta, _, geometries, (codes,) = pyogrio.raw.read(shapefile(archive), columns=["N03_007"], bbox=band.bounds)
    assert meta["crs"] in ("EPSG:6668", "EPSG:4326"), meta["crs"]
    hits = shapely.intersects(shapely.from_wkb(geometries), band)
    return sorted({str(code) for code, hit in zip(codes, hits) if hit and code and str(code).isdigit()})


def acquire(tmp, code, band, remaining):
    with request(CKAN + code) as response:
        resources = json.load(response)["result"]["resources"]
    candidates = [r for r in resources if "公共座標" in r["name"] and "筆R_2026" in r["name"]
                  and r["name"].endswith(".shp.zip")]
    if not candidates:
        raise ValueError("2026 public-coordinate parcel archive not published")
    features = []
    sources = []
    for resource in candidates:
        url = resource["url"]
        with request(url, "HEAD") as response:
            size = int(response.headers.get("Content-Length") or 0)
        if size > MAX_ARCHIVE_BYTES:
            raise ValueError(f"archive too large ({size} bytes)")
        archive = tmp / "registry.zip"
        download(url, archive, MAX_ARCHIVE_BYTES)
        shape_path = shapefile(archive)
        crs = pyogrio.read_info(shape_path)["crs"]
        assert crs, "archive lacks a coordinate reference system"
        native = Transformer.from_crs("EPSG:4326", crs, always_xy=True)
        meta, _, geometries, fields = pyogrio.raw.read(shape_path, bbox=native.transform_bounds(*band.bounds))
        shapes = shapely.from_wkb(geometries)
        if crs not in ("EPSG:6668", "EPSG:4326"):
            wgs = Transformer.from_crs(crs, "EPSG:4326", always_xy=True)
            shapes = shapely.transform(shapes, wgs.transform, interleaved=False)
        hits = shapely.intersects(shapes, band)
        names = meta["fields"]
        for i, hit in enumerate(hits):
            if not hit:
                continue
            props = {name: str(values[i]) if values[i] is not None else "" for name, values in zip(names, fields)}
            props["市区町村C"] = code
            # Retain the same registry-cell fields; discard unrelated source attributes.
            props = {k: props[k] for k in ("市区町村C", "市区町村名", "大字コード", "大字名", "丁目コード", "丁目名",
                     "小字コード", "小字名", "予備コード", "地番", "精度区分") if k in props}
            if not props.get("地番"):
                continue
            geometry = shapes[i]
            for part in shapely.get_parts(geometry):
                if part.geom_type == "Polygon" and not part.is_empty and band.intersects(part):
                    features.append({"type": "Feature", "geometry": shapely.geometry.mapping(part), "properties": props})
        sources.append({"url": url, "retrievedAt": stamp()})
    if not features:
        return {"status": "no-public-coordinate-lots-in-band", "resources": sources, "count": 0}
    if sum(len(json.dumps(f["geometry"]["coordinates"], separators=(",", ":")).encode()) + 100 for f in features) > remaining * 1.75:
        raise ValueError("municipality exceeds remaining registry budget")
    prepared = tmp / "band.geojson"
    prepared.write_text(json.dumps({"type": "FeatureCollection", "features": features}, ensure_ascii=False))
    subprocess.run([sys.executable, "-I", "scripts/moj/registry.py", str(prepared), CATALOG + code, "2026",
                    min(s["retrievedAt"] for s in sources), str(remaining)], check=True)
    return {"status": "bundled", "resources": sources, "count": len(features)}


def main():
    output = ROOT / "corridor/registry.json"
    regional = {}
    bands = {}
    entries = json.loads(output.read_text()).get("municipalities", {}) if output.exists() else {}
    with tempfile.TemporaryDirectory(prefix="pika-corridor-registry-") as directory:
        tmp = Path(directory)
        for region in json.loads((ROOT / "corridor/index.json").read_text())["regions"]:
            band = band_for(region)
            codes = municipalities(tmp, region["planning"][:2], band)
            regional[region["id"]] = codes
            for code in codes:
                bands.setdefault(code, []).append(band)
        print(f"Registry municipalities: {regional}", flush=True)
        for code, parts in sorted(bands.items()):
            if entries.get(code, {}).get("status") == "bundled":
                continue
            time.sleep(1)
            try:
                used = sum(p.stat().st_size for code in entries if entries[code].get("status") == "bundled"
                           for p in (ROOT / "registry").glob(f"{code}-*.json"))
                entry = acquire(tmp, code, shapely.union_all(parts), MAX_OUTPUT_BYTES - used)
            except (OSError, ValueError, RuntimeError, KeyError, AssertionError, subprocess.SubprocessError) as error:
                entry = {"status": "unavailable", "reason": str(error)}
            print(code, entry["status"], entry.get("count", entry.get("reason")), flush=True)
            entries[code] = {"source": CATALOG + code, "checkedAt": stamp(), **entry}
            output.write_text(json.dumps({"license": "CC BY 4.0", "boundarySource": N03,
                                         "regions": regional, "municipalities": entries}, ensure_ascii=False, indent=2) + "\n")


if __name__ == "__main__":
    main()
