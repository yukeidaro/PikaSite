"""Bundle intersecting municipal/prefectural scenario PL grids.

uv run --with pyogrio --with pyproj --with shapely --with numpy \
    scripts/moj/corridor_liquefaction.py
"""
import json
import math
import tempfile
import zipfile
from pathlib import Path

import pyogrio
import shapely
from pyproj import Transformer
from shapely.geometry import mapping

from corridor import download, stamp
from corridor_band import ROOT, band_for

SOURCES = {
    "shizuoka": ("https://www.geospatial.jp/ckan/dataset/shizuokakenhigaisoutei1811-02",
                 "https://www.geospatial.jp/ckan/dataset/f292a3ab-6df8-425d-b334-963a8ac2ddf1/resource/65641aed-dbd0-4ab7-af67-4a11b3cb0e6c/download/.zip"),
    "nagoya": ("https://data.bodik.jp/dataset/231002_0200030000_31",
               "https://data.bodik.jp/ja/dataset/e3e3e05a-95de-4897-8633-4887595c7562/resource/f0aaa74e-e43e-4335-b290-6253edd88234/download/earthquake_hazard_map-liquefaction.zip"),
}


def main():
    regions = json.loads((ROOT / "index.json").read_text())["regions"]
    for name, (source, resource) in SOURCES.items():
        with tempfile.TemporaryDirectory(prefix="pika-corridor-pl-") as d:
            path = Path(d)
            zip_path = path / "source.zip"
            download(resource, zip_path, 60_000_000)
            retrieved = stamp()
            with zipfile.ZipFile(zip_path) as archive:
                for file in archive.namelist():
                    suffix = Path(file).suffix.lower()
                    if suffix in (".shp", ".shx", ".prj", ".dbf"):
                        (path / ("data" + suffix)).write_bytes(archive.read(file))
            file = path / "data.shp"
            crs = pyogrio.read_info(file)["crs"]
            native = Transformer.from_crs("EPSG:4326", crs, always_xy=True)
            wgs = Transformer.from_crs(crs, "EPSG:4326", always_xy=True)
            for region in regions:
                if (region["id"] == "nagoya") != (name == "nagoya"):
                    continue
                band = band_for(region)
                _, _, raw, (pl,) = pyogrio.raw.read(file, columns=["PL"], bbox=native.transform_bounds(*band.bounds))
                shapes = shapely.transform(shapely.from_wkb(raw), wgs.transform, interleaved=False)
                grid = [{"type": "Feature", "geometry": mapping(shapely.set_precision(shape, .0000001)), "properties": {"pl": float(value)}}
                        for shape, value, hit in zip(shapes, pl, shapely.intersects(shapes, band))
                        if hit and math.isfinite(value) and 0 <= value < 150]
                (ROOT / (region["id"] + "-liquefaction.json")).write_text(json.dumps({
                    "type": "FeatureCollection", "source": source, "resource": resource, "retrievedAt": retrieved,
                    "license": "CC BY 4.0" if name == "nagoya" else "CC BY", "features": grid,
                }, ensure_ascii=False, separators=(",", ":")) + "\n")
                print(region["id"], len(grid), "cells")


if __name__ == "__main__":
    main()
