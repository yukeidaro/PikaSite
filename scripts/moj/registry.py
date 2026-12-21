"""Bundle registry-map parcels for lot-number search. Run from the repo root:

    python3 -I scripts/moj/registry.py <aigid-geojson> <source-url> <year>

Input: the AIGID conversion of the Ministry of Justice registry map XML for one municipality
(public coordinates only), e.g. 36404_板野郡板野町_公共座標4系_筆R_2026.geojson from
https://www.geospatial.jp/ckan/dataset/aigid-moj-36404 (CC BY 4.0, source data: 法務省 登記所備付地図データ).
Output: public/data/registry/<code>-<x>-<y>.json cells of about 2 km, and public/data/registry/manifest.json.
Each lot is [大字コード, 大字名, 丁目コード, 小字コード, 小字名, 予備コード, 地番, 精度区分, rings, 丁目名].
The trailing 丁目名 (NFKC, e.g. 7丁目) is empty where the sheet has none; older cells stop at rings.
"""
import json
import math
import sys
import unicodedata
from collections import defaultdict
from pathlib import Path

source, url, year = sys.argv[1], sys.argv[2], sys.argv[3]
out = Path('public/data/registry')
out.mkdir(parents=True, exist_ok=True)
features = json.loads(Path(source).read_text())['features']
first = features[0]['properties']
code, city = first['市区町村C'], first['市区町村名']
cells = defaultdict(list)
for feature in features:
    p = feature['properties']
    assert p['市区町村C'] == code and feature['geometry']['type'] == 'Polygon'
    rings = [[[round(x, 6), round(y, 6)] for x, y in ring] for ring in feature['geometry']['coordinates']]
    lon, lat = rings[0][0]
    cells[(math.floor(lon * 50), math.floor(lat * 50))].append(
        [p['大字コード'], p.get('大字名') or '', p['丁目コード'], p['小字コード'], p.get('小字名') or '', p['予備コード'], p['地番'], p.get('精度区分') or '', rings, unicodedata.normalize('NFKC', p.get('丁目名') or '')])

manifest_path = out / 'manifest.json'
manifest = json.loads(manifest_path.read_text()) if manifest_path.exists() else {'cells': [], 'municipalities': {}}
manifest['cells'] = [cell for cell in manifest['cells'] if cell['code'] != code]
def cell_text(lots):
    return json.dumps({'code': code, 'city': city, 'lots': lots}, ensure_ascii=False, separators=(',', ':'))

if len(sys.argv) > 5 and sum(len(cell_text(lots).encode()) for lots in cells.values()) > int(sys.argv[5]):
    sys.exit('Municipality would exceed registry output limit')
for (x, y), lots in sorted(cells.items()):
    name = f'{code}-{x}-{y}.json'
    (out / name).write_text(cell_text(lots))
    # Actual geometry bounds include lots reaching into neighbouring cells.
    xs, ys = zip(*(point for lot in lots for ring in lot[8] for point in ring))
    manifest['cells'].append({'file': 'registry/' + name, 'code': code, 'bbox': [min(xs), min(ys), max(xs), max(ys)], 'count': len(lots)})
manifest['municipalities'][code] = {
    'name': city, 'lots': len(features), 'year': year, 'url': url,
    'source': f'登記所備付地図データ（法務省）{year}年版 · AIGIDによるGeoJSON変換（公共座標の筆のみ）を加工して作成',
}
if len(sys.argv) > 4:
    manifest['municipalities'][code]['retrievedAt'] = sys.argv[4]
# Local search origins for the existing radius search, including villages where
# the national geocoder only recognizes the municipality or is unavailable.
origins = defaultdict(list)
for lots in cells.values():
    for _, oaza, _, _, aza, _, _, _, rings, chome in lots:
        if oaza:
            origins[oaza].append(rings[0][0])
            if aza:
                origins[oaza+aza].append(rings[0][0])
            if chome:
                origins[oaza+chome].append(rings[0][0])
                if aza:
                    origins[oaza+chome+aza].append(rings[0][0])
centers = {}
for name, points in sorted(origins.items()):
    centers[name] = [round((min(axis)+max(axis))/2,6) for axis in zip(*points)]
manifest['municipalities'][code]['centers'] = centers
manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=1))
print(code, city, len(features), 'lots in', len(cells), 'cells')
