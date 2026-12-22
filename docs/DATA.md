# Data sources and refresh

**English** · [日本語](DATA.ja.md)

Bundled datasets are in `public/data/`; manifests retain original URLs, exact queries, bounding boxes, retrieval timestamps and coverage/status.

```sh
npm run fetch:power
npm run fetch:tiles
npm run fetch:zoning
```

- `fetch-power.mjs`: real OSM substations, lines, DC tags and regional roads, plus detailed sample-surroundings **all highway classes, buildings, railways and waterways**. Sends a User-Agent; retries transient failures with backoff and rejects incomplete results. Alternate Overpass endpoint supported. Detailed feature manifests preserve their actual queries and coverage.
- `fetch-tiles.mjs`: downloads **unmodified** GSI/hazard PNGs and aerial JPGs, deriving exact coverage from irregular polygon bounds. `--japan` refreshes native low-zoom national coverage; `--observed` acquires the actual navigation requests recorded in `public/data/navigation-tile-coverage.json`. Run `node scripts/prepare-data.mjs` afterwards. The production build streams GSI light, standard and photographic basemaps when external services are enabled. It publishes the light map at z4–7 for offline overview, the separately indexed corridor thumbnails and the bundled analytical evidence. Historical raster downloads remain in the source checkout for provenance and deterministic testing.
- `fetch-zoning.mjs`: downloads official MLIT A29 archives, extracts their original **2019** GeoJSON, and spatially filters to demo-site neighborhoods. Requires the system `unzip` command. No invented zoning; uncovered locations are unknown. This historical dataset is not current legal confirmation.
- `samples.json`: nine different irregular, aerial/OSM-informed illustrative land blocks (including concave/elongated shapes), **not cadastral boundaries, vacancy, listings or ownership claims**. Each includes its boundary/current-use basis. Eight avoid mapped interior crossings/buildings; **Shiroi is explicitly the road-crossing caution example**. A tenth, **Hibikinada offshore**, is an illustrative sea-area polygon for the underwater data center concept, not a permitted, surveyed or fishing-rights-cleared area. `scripts/reshape-samples.mjs` records the reproducible geometry choices, not official cadastral data.
- `prepare-data.mjs` runs after acquisition and before builds: retain only used source properties/geometry types, round coordinates to six decimals, and partition roads into nearby 0.1° cells loaded per evaluated site. Regional power files are now approximately 0.17–0.79 MB uncompressed instead of 1.6–12.8 MB. Source IDs, exact original queries, vintage and acquisition dates remain in the data/manifests; this processing is not a new source retrieval. A compact tile index replaces the verbose provenance ledger at runtime. Successful bundled GeoJSON responses are validated before use; invalid data produces an explicit unavailable/retry state.

Attribution: [GSI](https://maps.gsi.go.jp/development/ichiran.html), [Hazard Map Portal](https://disaportal.gsi.go.jp/hazardmapportal/hazardmap/copyright/opendata.html), [MLIT National Land Numerical Information A29](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-A29-v2_1.html), [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL 1.0.

For the Hamamatsu address demo, [MLIT A55 (FY2024)](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-A55-2024.html) was checked on 2026-12-21. The bundled city file `planning/22130.json` covers the point returned by GSI in ward `22138`. A55 maps it inside an urbanization area and an industrial use zone; check the current designation with the city.

The production build publishes the A55 municipality payloads only as `.json.gz`; the browser decompresses them. Coordinates and attributes are unchanged. Source checkout and Vite development use the original JSON.

The [OSM map window](https://api.openstreetmap.org/api/0.6/map?bbox=137.705,34.692,137.721,34.705) was downloaded on 2026-12-21. `node scripts/prepare-osm-window.mjs hamamatsu INPUT.osm RETRIEVAL_TIMESTAMP` extracts roads, buildings, railways, waterways and farmland without names or contributor metadata. `power-manifest.json` records its exact coverage and retrieval date. The [Hazard Map Portal flood tile](https://disaportaldata.gsi.go.jp/raster/01_flood_l2_shinsuishin_data/16/57837/26025.png) and nearby hazard/DEM tiles were acquired on 2026-12-21; the tile manifest keeps the individual URLs, dates and coverage responses. The GSI address point is in the **0.5 m to under 3.0 m** class according to the [official legend](https://disaportal.gsi.go.jp/hazardmapportal/hazardmap/copyright/img/shinsui_legend3.png).

## Active faults and welcome zones

The optional GSI [Active Fault Map](https://maps.gsi.go.jp/development/ichiran.html#afm) streams `https://cyberjapandata.gsi.go.jp/xyz/afm/{z}/{x}/{y}.png` (z11–16). The tile catalogue permits live requests with attribution; see the [terms](https://www.gsi.go.jp/kikakuchousei/kikakuchousei40182.html) and [accuracy and use notes](https://www.gsi.go.jp/bousaichiri/use.html). Verified 2026-12-21 (including [a z16 tile](https://cyberjapandata.gsi.go.jp/xyz/afm/16/58412/25221.png) and the [official sheet index](https://cyberjapandata.gsi.go.jp/xyz/afm_spec/2/3/1.geojson)). The sheet index describes map coverage, not fault traces.

With external services enabled, the active-fault item compares connected red pixels on the native z16 map against the parcel and its configurable buffer (default 1 km). It is an approximate reading of the [red land-fault symbols](https://www.gsi.go.jp/common/000084060.pdf), not a digitized fault dataset. Black and green symbols, including inferred land and offshore traces, require manual review. A gap or a missing tile cannot establish absence. The result is not scored and appears in hazard row 11 of the survey sheet.

[METI's siting guidance](https://www.meti.go.jp/shingikai/enecho/denryoku_gas/saisei_kano/smart_power_grid_wg/pdf/001_05_00.pdf) points to utility-led publication, and the [TDGC directory](https://www.tdgc.jp/areainfo/zonemap/) links all ten service areas (checked 2026-12-21). The app links the utility publications instead of tracing map images or reusing undocumented map feeds. Public deliverables include PDFs, images and interactive sites; Hokkaido's website uses GeoJSON internally, but no licensed GIS release suitable for a third-party overlay was identified. The maps are siting references, not supply offers.

## Railway corridor scan

The Hamamatsu, Shizuoka and Nagoya extracts contain named Tokaido Shinkansen and Tokaido Main Line ways, plus the Chuo Main Line in Nagoya, from [OpenStreetMap](https://www.openstreetmap.org/copyright) (ODbL 1.0; retrieved **2026-12-21**). `public/data/corridor/index.json` records the query, endpoint, timestamp and extraction bounds. Only track geometry, way IDs, line class and bridge / layer-derived flags are retained. The scan reads the existing [MLIT A55 FY2024](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-A55-2024.html) zoning.

The corridor has separate power files covering each track envelope plus 6 km, spanning the full 1 km scan band and its neighboring municipalities. The files contain OSM substations, voltage-tagged lines and data-center tags from [Geofabrik's dated Chubu extract](https://download.geofabrik.de/asia/japan/chubu/chubu-261220.osm.pbf) (OSM snapshot 2026-12-20 UTC; acquired **2026-12-22 JST**). Exact bounds, source and dates are in `*-power.geojson.gz`. Only object IDs, geometry, voltage and allowlisted classification/status tags are kept. Raw names, operator names and contributor metadata are not retained. The same source gives `*-mapped-use.geojson.gz`, including sports pitches, baseball tags and mapped freight yards. [`aerial-land-use.geojson`](../public/data/corridor/aerial-land-use.geojson) records three approximate outlines adapted from GSI `seamlessphoto`: a visible baseball infield and surrounding field, a landscaped traffic island and a waterfront work yard. The file records the original tiles and their **2026-12-22 JST** download dates, not the capture dates.

The full included stretches use A55 from the municipalities intersecting a 1 km band. Unzoned or unclassified land is not inferred from a blank area. The same band is used to acquire [Hazard Map Portal](https://disaportal.gsi.go.jp/hazardmapportal/hazardmap/copyright/opendata.html) z16 maximum-scenario flood, storm surge, tsunami and three landslide layers, [GSI](https://maps.gsi.go.jp/development/ichiran.html) elevation tiles and `seamlessphoto` aerial thumbnails. The December 21–22, 2026 retrievals are recorded per tile in `tile-manifest.json` and `corridor/photos.json`; captured 200 and 404 responses are distinct from missing requests. Thumbnails are visual evidence, not proof of vacancy; their acquisition dates are not the dates the photos were taken.

Railway areas, building footprints, parking, and road/rail lines use [OSM Overpass](https://overpass-api.de/) and the [Geofabrik Chubu extract](https://download.geofabrik.de/asia/japan/chubu.html), ODbL 1.0. The manifests record successful Overpass windows and the fallback's retrieval date and OSM snapshot. The fetch script can identify and retry missing windows. Railway facility category, OSM ID and presence of `operator`/`name` tags are retained, not the raw names. The regional extract does not guarantee that every real-world building or facility is mapped. Each on-demand spatial cell inherits the source and timestamp of its regional manifest.

Open-land mode adds the [GSI Vector Tile Experiment](https://github.com/gsi-cyberjapan/gsimaps-vector-experiment) native z16 `building` and `waterarea` layers. Under the [GSI terms](https://www.gsi.go.jp/kikakuchousei/kikakuchousei40182.html) (PDL 1.0), this is attributed as adapted data; the experiment notes these tiles are not basic surveying results. `corridor/open/index.json` records the actual December 21–22, 2026 retrievals, z16 tile URLs, OSM snapshot, and five completeness samples per region. A fragment counts as matched when OSM footprints cover at least half of its in-band GSI area; the summed overlap divided by summed GSI area is a separate measure. These are samples, not regional building inventories. Clipped GSI building GeoJSON, pre-cut open outlines, and their aerial sample grids are static data, separate from JavaScript. Photos use GSI [`seamlessphoto`](https://maps.gsi.go.jp/development/ichiran.html#seamlessphoto) z18; the download date is not the capture date.

To regenerate, download the Chubu PBF from the source above into a cache directory. Pass the actual PBF retrieval time to `corridor_osm.py`. The third argument writes a separate open-land extract and does not replace the legacy evidence cells. Preserve original download records when reusing a cache.

```sh
uv run --with shapely --with osmium python scripts/moj/corridor_osm.py "$CACHE/chubu.osm.pbf" "$RETRIEVED_AT" "$CACHE"
uv run --with shapely --with osmium --with mapbox-vector-tile --with numpy --with pillow --with requests \
  python scripts/moj/corridor_open.py "$CACHE"
```

[AIGID's 2026 Ministry of Justice registry maps](https://www.geospatial.jp/ckan/dataset?q=aigid-moj) (CC BY 4.0) supply public-coordinate lots intersecting the railway band in the existing registry format; `corridor/registry.json` records each municipality's source, retrieval and availability. No owner records are included. Official scenario grids for [Shizuoka Prefecture](https://www.geospatial.jp/ckan/dataset/shizuokakenhigaisoutei1811-02) (CC BY, Nankai Trough base case) and [Nagoya](https://data.bodik.jp/dataset/231002_0200030000_31) (CC BY 4.0) supply published liquefaction PL values; outside the grid or without a valid value, PL is unknown. Each regional file lists its source archive and retrieval date.

The municipality labels for locked trial candidates use [MLIT N03 administrative boundaries](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N03-v3_1.html), [Shizuoka](https://nlftp.mlit.go.jp/ksj/gml/data/N03/N03-2025/N03-20250101_22_GML.zip) and [Aichi](https://nlftp.mlit.go.jp/ksj/gml/data/N03/N03-2025/N03-20250101_23_GML.zip), downloaded **2026-12-22 JST**, CC BY 4.0. `corridor_municipalities.py` clips these to the bundled corridor regions and retains only the official municipality or ward name and outline. A candidate gets the label containing its representative point; unmatched locations are unconfirmed. This dataset does not affect screening or ranking.

Run the same open-land generation command with `--refresh-evidence` instead of `"$CACHE"` to recompute aerial samples and large-building buffers from bundled data without changing candidate outlines. Near-site building evidence combines the existing OSM footprints and GSI building polygons (including fragments rejoined at tile seams). These footprints are not a complete building inventory.

Open-land exclusions also use the [MLIT P29 FY2023 school points](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-P29-2023.html), [MLIT A55 FY2024 urban parks and land readjustment districts](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-A55-2024.html) (both CC BY 4.0), GSI z16 water polygons and the public Geofabrik OSM extract. The manifests record the source archives and retrieval timestamps (December 22, 2026 JST); `*-water-coverage.json.gz` records individual requests. P13 (FY2011) is [marked noncommercial](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-P13.html), so it is not redistributed. The A55 park layer maps planning designations, not a complete inventory of parks in operation. District boundaries clipped to the rail band are bundled as `readjustmentAreas` in the regional files. They do not indicate project progress, current availability or sale status.

The two `corridor/aerial-obstructions.geojson` outlines are adapted from visible features in GSI `seamlessphoto`; the file records exact tiles and acquisition timestamps. Their shapes and interpretations are approximate and reflect the image, not a current construction or survey record. Only source geometry and allowlisted classifications are used; official facility names and addresses are not needed.

After regenerating the open outlines, rebuild their screening masks with the OSM extract created above. Save the original [P29 nationwide archive](https://nlftp.mlit.go.jp/ksj/gml/data/P29/P29-23/P29-23_GML.zip) and A55 GeoJSON archives for [Shizuoka](https://nlftp.mlit.go.jp/ksj/gml/data/A55/A55-24/A55-24_22000_GEOJSON.zip) and [Aichi](https://nlftp.mlit.go.jp/ksj/gml/data/A55/A55-24/A55-24_23000_GEOJSON.zip) in `"$CACHE"`, with their actual ISO 8601 acquisition timestamps in `P29.retrieved`, `22000.retrieved` and `23000.retrieved` respectively.

```sh
uv run --with shapely --with osmium --with mapbox-vector-tile --with numpy --with pillow --with requests \
  python scripts/moj/corridor_power.py "$PBF" "$PBF_URL" "$RETRIEVED_AT"
uv run --with shapely --with osmium --with mapbox-vector-tile --with numpy --with pillow --with requests \
  python scripts/moj/corridor_screen.py "$CACHE"
```

Pass `--refresh-land-use` to `corridor_screen.py` to update only the mapped and aerial-review masks from the bundled inputs.

`corridor/public-plans.geojson` is an optional, non-exhaustive layer. It includes Shizuoka Prefecture's published [market-sounding results for the western station-south land](https://www.pref.shizuoka.jp/machizukuri/chiikishinko/miryokuchiiki/1040208/1056713.html) and [interim-use tender for the eastern land](https://www.pref.shizuoka.jp/kensei/nyusatsukobai/nyusatsusports/1087017.html) (retrieved **2026-12-22**). Approximate polygons use the [western plan drawing](https://www.pref.shizuoka.jp/_res/projects/default_project/_page_/001/056/713/02.pdf) and the [eastern location/layout drawing](https://www.pref.shizuoka.jp/_res/projects/default_project/_page_/001/087/017/03_siryou1.pdf), aligned to matching street and parcel edges in the [bundled 2026 cadastral map](https://www.geospatial.jp/ckan/dataset/aigid-moj-22102) (CC BY 4.0, retrieved **2026-12-21 UTC**). The split joins the northern and southern edges at the divider shown on page 2 of the eastern drawing; the resulting areas agree approximately with the published 1.46 ha and 0.97 ha. Geometry and notices are screening evidence, not survey boundaries, permissions or statements about current availability.

Refresh tracks with `node scripts/fetch-corridor.mjs`, tile coverage with `node scripts/fetch-corridor-coverage.mjs --hazards` and thumbnails with `--photos-only`; then run `node scripts/prepare-data.mjs`. For the OSM and registry rebuild, see `scripts/fetch-corridor-osm.mjs`, `scripts/moj/corridor_osm.py`, `scripts/moj/corridor.py` and `scripts/moj/corridor_liquefaction.py` for commands and source inputs.

## Survey evidence maps

Open **Survey results → Evidence maps** to compare the same parcel and scale across the location, zoning, agriculture, forest and hazard maps. Hatching marks missing tiles. Uncoloured areas can also have incomplete coverage. The submission sheet can append the location map to the printout.

Forest polygons are adapted from MLIT's [National Land Numerical Information, A13, FY2015](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-A13-2015.html) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The licence excludes Okayama from this build. Source maps are approximately 1:50,000 and vary in age. The build simplifies national forests, private forests in regional plans and protected forests at roughly 6 m tolerance and clips them into quarter-degree cells. The sheet gives office replies precedence and flags mapped overlaps for verification.

Use fresh cache and output directories for a new edition and check coverage and licensing before replacing the bundled files. Optionally append two-digit prefecture codes to limit processing.

```sh
uv run --with shapely --with pyogrio --with numpy scripts/prepare-forest.py /tmp/pika-a13 public/data/forest
```

## Bundled lot search

Itano in Tokushima uses the public-coordinate parcels extracted from [AIGID's 2026 GeoJSON conversion of Ministry of Justice registry maps](https://www.geospatial.jp/ckan/dataset/aigid-moj-36404) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See `scripts/moj/registry.py` for the build. Locality coordinates provide search origins only. Boundaries use the registry geometry.

The same Itano window includes six hazard layer responses at z16 from the [Hazard Map Portal](https://disaportal.gsi.go.jp/hazardmap/copyright/opendata.html), adapted for comparison. Hatching indicates missing tiles. An uncoloured area may lack coverage.

The [MAFF 2026 field polygons](https://www.maff.go.jp/j/tokei/census/shuraku_data/2025/mb/index.html) were accessed on 2026-12-19 and processed for six windows around Inzai, Shiroi, Itano, Kochi, Kushiro and Ishikari. See `public/data/fields/index.json` for coverage. Join and unzip all parts for prefectures 01, 12, 36 and 39, then run `python scripts/field-map.py INPUT_FOLDER` with pyogrio and Shapely 2. Reported areas sum intersections of field polygons with the site for fully covered views only. MAFF field type and MLIT A12 regional designations need separate verification against lot records. See [Japanese source notes](DATA.ja.md) for WAGRI, EADAS and local water authority access.

Under **Check sources**, download only the parcel geometry for [EADAS import](https://eadas.env.go.jp/eiadb/ebidbs/contents/gisbackmanual.pdf#page=39), or check the water service area and ledger through local links and the [J-LIS directory](https://www.j-lis.go.jp/spd/map-search/cms_1069.html). Never infer absence from missing map data. The water inquiry preview lists remaining questions for manual copying. Applying either check adds notes to the survey and CSV. Save the candidate to keep the entry. Boundary edits invalidate these checks. A manual check does not change the score or count as an office reply.

With external services disabled, search for `徳島県板野郡板野町大寺字郡頭84-1、84-2、85-1、85-2`, select the four parcels and open the survey. The parcels and bundled hazard evidence are available without external services; the detailed light map and aerial background require them.

## Adding a demo region

1. Add its stable region ID, bbox and **utilityArea** policy (`kanto`, `kansai`, `chubu`, `hokkaido`, `kyushu`) to `scripts/regions.mjs` and its marker metadata; add irregular illustrative polygons with real boundary/current-use notes to `public/data/samples.json`. Utility-area metadata, not sample IDs, selects voltage bands. New utility areas require a documented policy and regression coverage.
2. Add the relevant official A29 archive/prefecture to `scripts/fetch-zoning.mjs`. Retain the source vintage and mark genuinely uncovered zoning unknown; never copy another region's zoning.
3. Run all three acquisition commands. Check `power-manifest.json` links the region ID to the correct GeoJSON/bbox, zoning includes the sample neighborhood or an explicit unknown, and every required tile has a real source/status/date. Tile coverage derives from sample geometry, not an ID allowlist.
4. Build and run the full browser suite: the regional smoke check iterates **every sample**. Inspect evidence and site/overview imagery, confirm missing power is distinguished from a failed bundled download, and keep source attribution intact.
