import json
from math import cos, radians
from pathlib import Path

import shapely
from shapely.geometry import shape

ROOT = Path("public/data/corridor")


def band_for(region):
    tracks = json.loads((ROOT / (region["id"] + ".geojson")).read_text())
    mx, my = cos(radians(region["center"][1])) * 111320, 111000
    ways = shapely.union_all([shape(f["geometry"]) for f in tracks["features"]])
    metric = shapely.transform(ways, lambda x, y: (x * mx, y * my), interleaved=False)
    # A 3 m pad covers variation in the local metric scale across the extract.
    return shapely.transform(metric.buffer(1003), lambda x, y: (x / mx, y / my), interleaved=False)
