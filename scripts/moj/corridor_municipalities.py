"""Bundle N03 municipality/ward boundaries near the three corridor regions.

Run from the repository root:
    uv run --with pyogrio --with pyproj --with shapely --with numpy scripts/moj/corridor_municipalities.py
"""
import gzip
import json
import tempfile
from pathlib import Path

import pyogrio
import shapely
from shapely.geometry import box, mapping

from corridor import N03, ROOT, download, shapefile, stamp


def main():
    path = ROOT / "corridor"
    regions = json.loads((path / "index.json").read_text())["regions"]
    features = []
    sources = {}
    with tempfile.TemporaryDirectory(prefix="pika-corridor-n03-") as tmp:
        for pref in sorted({region["planning"][:2] for region in regions}):
            archive = Path(tmp) / f"{pref}.zip"
            url = N03.format(pref)
            download(url, archive, 20_000_000)
            sources[url] = stamp()
            for region in regions:
                if not region["planning"].startswith(pref):
                    continue
                w, s, e, n = region["bbox"]
                extent = box(w - .02, s - .02, e + .02, n + .02)
                meta, _, geometries, (cities, wards, codes) = pyogrio.raw.read(shapefile(archive),
                    columns=["N03_004", "N03_005", "N03_007"], bbox=extent.bounds)
                assert meta["crs"] in ("EPSG:6668", "EPSG:4326"), meta["crs"]
                for shape, city, ward, code in zip(shapely.from_wkb(geometries), cities, wards, codes):
                    if not city or not code:
                        continue
                    clipped = shapely.make_valid(shape).intersection(extent)
                    for part in shapely.get_parts(clipped):
                        if part.geom_type != "Polygon":
                            continue
                        part = shapely.set_precision(part, 0.000001)
                        if not part.is_empty:
                            features.append({"type": "Feature", "geometry": mapping(part),
                                             "properties": {"name": city + (ward or "")}})
    assert features and len(sources) == 2
    payload = {"type": "FeatureCollection", "features": features, "sources": sources, "license": "CC BY 4.0"}
    (path / "municipalities.geojson.gz").write_bytes(gzip.compress(
        json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode(), mtime=0))
    print(f"Bundled {len(features)} N03 boundary parts from {sources}")


if __name__ == "__main__":
    main()
