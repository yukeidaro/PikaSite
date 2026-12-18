"""Build local 2026 field boundaries. Requires pyogrio + shapely 2.
Download ALL split ZIP parts per prefecture, concatenate in order and unzip into argv[1].
https://www.maff.go.jp/j/tokei/census/shuraku_data/2025/mb/index.html
Source: 農林水産省「筆ポリゴンデータ」2026年版を抽出・加工（2026-12-19利用）。
No farm pin, ownership, cadastral boundary or statutory designation is inferred.
"""
from pathlib import Path
import gzip
import json
import sys
import pyogrio
import shapely

# Coverage windows, not municipality boundaries. Keep entire intersecting polygons.
areas = {
    '12-inzai': [140.09, 35.76, 140.26, 35.88],
    '12-shiroi': [140.00, 35.76, 140.09, 35.86],
    '36-itano': [134.39, 34.10, 134.55, 34.20],
    '39-kochi': [133.46, 33.49, 133.65, 33.65],
    '01-kushiro': [144.05, 42.94, 144.36, 43.17],
    '01-ishikari': [141.23, 43.15, 141.43, 43.28],
}

def encode(ring):
    x = y = 0
    out = []
    for lng, lat in ring.coords:
        u, v = round(lng * 1e6), round(lat * 1e6)
        out.extend([u-x, v-y])
        x, y = u, v
    return out

folder = Path('public/data/fields')
folder.mkdir(parents=True, exist_ok=True)
for key, bounds in areas.items():
    source = Path(sys.argv[1]) / f'MB0001_2026_2025_{key[:2]}.fgb'
    meta, _, geom, (types, years) = pyogrio.raw.read(source, bbox=tuple(bounds), columns=['land_type','issue_year'])
    assert meta['crs'] == 'EPSG:4612' and len(types) and set(years) == {2026} and set(types) <= {100,200}
    rows = []
    for shape, kind in zip(shapely.from_wkb(geom), types):
        for p in shapely.get_parts(shape):
            assert p.geom_type == 'Polygon'
            rows.append([int(kind), [encode(r) for r in [p.exterior, *p.interiors]]])
    content = json.dumps(dict(bounds=bounds, rows=rows), separators=(',',':')).encode()
    output = folder / (key+'.bin')
    output.write_bytes(gzip.compress(content, compresslevel=8, mtime=0))
    print(key, len(rows), output.stat().st_size)
(folder/'index.json').write_text(json.dumps(areas, indent=2)+'\n')
