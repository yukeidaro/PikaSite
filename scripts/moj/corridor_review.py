"""Make regional review tables and 768px annotated JPEGs from the corridor exports."""

from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from math import ceil, floor
from pathlib import Path
import sys

from PIL import Image, ImageDraw
from shapely.geometry import shape

from corridor_open import DATA, OUT, PZ, ROOT, get_photo, read_json, tile_xy, write_json

SIZE = 768
REGIONS = {"hamamatsu": "浜松", "shizuoka": "静岡", "nagoya": "名古屋"}
LINE = {"main": "本線", "shinkansen": "新幹線", "chuo": "中央線"}
UNCONFIRMED = "未確認"


def ranked_sites(directory):
    by_region = defaultdict(list)
    for geojson in sorted(directory.glob("*-*.geojson")):
        data = read_json(geojson)
        city = data["metadata"]["city"]
        if data["metadata"]["candidate_mode"] != "open":
            raise ValueError(f"Not an open-land export: {geojson.name}")
        for f in data["features"]:
            if f["properties"]["proposal_rank"] is not None:
                by_region[city].append((f["properties"], shape(f["geometry"]), geojson.stem))
    for city in REGIONS:
        options = sorted(by_region[city], key=lambda row: (row[0]["reuse_tier"], row[0]["constrained"], -row[0]["proposal_score"],
                                                            -row[0]["confidence"], -row[0]["area_m2"], row[2], row[0]["id"]))
        selected = []
        for values, geometry, route in options:
            if any(g.intersects(geometry) and g.intersection(geometry).area / min(g.area, geometry.area) >= .65
                   for _, g, _ in selected):
                continue
            selected.append((values, geometry, route))
            if len(selected) == 10:
                break
        if len(selected) != 10:
            raise ValueError(f"{city}: only {len(selected)} distinct assessed candidates")
        yield city, selected


def aerial_image(directory, cache, existing, city, rank, geometry):
    w, s, e, n = geometry.bounds
    to_pixels = lambda lon, lat: tuple(v * 256 for v in tile_xy(lon, lat, PZ))
    left, top = to_pixels(w, n)
    right, bottom = to_pixels(e, s)
    span = max(176, ceil(max(right - left, bottom - top) * 1.44))
    x0, y0 = floor((left + right - span) / 2), floor((top + bottom - span) / 2)
    tx, ty = x0 // 256, y0 // 256
    ex, ey = (x0 + span - 1) // 256, (y0 + span - 1) // 256
    mosaic = Image.new("RGB", ((ex - tx + 1) * 256, (ey - ty + 1) * 256), "#cbd5e1")
    used = []
    for x in range(tx, ex + 1):
        for y in range(ty, ey + 1):
            _, record = get_photo(cache, existing, (x, y))
            used.append({k: record[k] for k in ("url", "status", "retrievedAt")})
            if record["status"] == 200:
                path = DATA / record["path"]
                if not path.is_file():
                    path = cache / f"seamlessphoto/{PZ}/{x}/{y}.jpg"
                with Image.open(path) as image:
                    mosaic.paste(image, ((x - tx) * 256, (y - ty) * 256))
    off_x, off_y = x0 - tx * 256, y0 - ty * 256
    canvas = mosaic.crop((off_x, off_y, off_x + span, off_y + span)).resize((SIZE, SIZE), Image.Resampling.LANCZOS)
    draw = ImageDraw.Draw(canvas)
    for ring in (geometry.exterior, *geometry.interiors):
        points = [((x - x0) * SIZE / span, (y - y0) * SIZE / span) for x, y in (to_pixels(*p) for p in ring.coords)]
        draw.line(points, fill="#0f172a", width=7, joint="curve")
        draw.line(points, fill="#38bdf8", width=4, joint="curve")
    missing = sum(record["status"] != 200 for record in used)
    caption = "GSI seamlessphoto (z18); outline added by PikaSite" + (" | Some imagery unavailable" if missing else "")
    draw.rectangle((0, SIZE - 24, SIZE, SIZE), fill="#0f172a")
    draw.text((8, SIZE - 20), caption, fill="white", font_size=14)
    relative = f"aerial/{city}-{rank}.jpg"
    canvas.save(directory / relative, quality=91, optimize=True)
    return dict(image=relative, tiles=used)


def metres(value):
    return UNCONFIRMED if value is None else f"{value:,.0f}"


def land_reason(values):
    label = values["open_land_label"].replace("（OSM）", "")
    if values["likely_attached_parking"]:
        label += "・附属駐車場の可能性"
    photo = values["aerial"]
    if photo["suggestsInUse"]:
        label += "・写真で車両等の利用の可能性"
    elif photo["suggestsStructures"]:
        label += "・写真で建物の可能性"
    elif photo["suggestsBare"]:
        label += "・写真で裸地・砂利の可能性"
    elif values["reuse_tier"] == 1 and values["open_land_type"] == "plain":
        label += "・写真で植生の可能性"
    return label


def main(directory, cache):
    directory, cache = Path(directory), Path(cache)
    (directory / "aerial").mkdir(exist_ok=True)
    photo_records = {**read_json(DATA / "tile-manifest.json")["tiles"], **read_json(ROOT / "photos.json")["tiles"]}
    for region in read_json(OUT / "index.json")["regions"].values():
        for record in read_json(OUT / region["photoCoverage"]):
            key = record["url"].split("/xyz/")[-1].removesuffix(".jpg")
            photo_records[key] = record
    markdown, index = [], []
    with ThreadPoolExecutor(max_workers=6) as pool:
        for city, selected in ranked_sites(directory):
            markdown += [f"### {REGIONS[city]}", "",
                         "| 順位・航空写真 | 区間・候補ID | 中心（緯度, 経度） | 面積 m² | 土地利用・順位の根拠 | 用途地域 | 制約の根拠 | 変電所 m（OSM ID） | 住宅 m | 提案点／確度 |",
                         "|---:|---|---|---:|---|---|---|---|---:|---:|"]
            jobs = [pool.submit(aerial_image, directory, cache, photo_records, city, i, g)
                    for i, (_, g, _) in enumerate(selected, 1)]
            for rank, ((values, _, route), job) in enumerate(zip(selected, jobs), 1):
                image = job.result()
                lon, lat = values["center"]
                _, line, stretch = route.split("-")
                reasons = "／".join(values["constraint_labels"]) or "該当根拠なし（取得範囲内）"
                station = metres(values["substation_m"])
                if values["substation_osm_id"]:
                    station += f' ({values["substation_osm_id"]})'
                score = f'{values["proposal_score"]}／{values["confidence"]}%'
                markdown.append(f'| [{rank}]({image["image"]}) | {LINE[line]}{"・全区間" if stretch == "regional" else "・駅周辺"} #{values["id"]} '
                                f'| {lat:.5f}, {lon:.5f} | {values["area_m2"]:,.0f} | {land_reason(values)} | {values["zoning"]} | {reasons} '
                                f'| {station} | {metres(values["home_m"])} | {score} |')
                index.append({"region": city, "regional_rank": rank, "stretch": route, **image, **values})
            markdown.append("")
    write_json(directory / "regional-top10.json", index)
    (directory / "regional-top10.md").write_text("\n".join(markdown))
    print(f"{len(index)} ranked sites; {sum(any(tile['status'] != 200 for tile in site['tiles']) for site in index)} JPEGs with missing tiles")


if __name__ == "__main__":
    main(*sys.argv[1:])
