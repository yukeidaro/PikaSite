"""Allowlisted OSM evidence for the default open-land mode."""

SCHOOLS = {"school", "kindergarten", "college", "university"}
PARKS = {"park", "garden", "playground", "pitch", "sports_centre", "stadium", "track", "golf_course"}
BLOCK_ROADS = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street"}
SCREEN_KEYS = ("amenity", "landuse", "leisure", "natural", "waterway", "man_made", "harbour", "building", "construction")


def screening_tags(tags, geometry):
    a, l, n, w, m, b = (tags.get(k) for k in ("amenity", "landuse", "natural", "waterway", "man_made", "building"))
    kinds = []
    if geometry == "point":
        if a in SCHOOLS:
            kinds.append("schoolPoint")
    elif geometry == "area":
        if l == "education" or a in SCHOOLS and b in {None, "no"}:
            kinds.append("school")
        if b in SCHOOLS or a in SCHOOLS and b not in {None, "no"}:
            kinds.append("schoolBuilding")
        if tags.get("leisure") in PARKS or l in {"recreation_ground", "village_green", "cemetery"} or a == "grave_yard":
            kinds.append("park")
        if n == "wood" or l == "forest":
            kinds.append("woodland")
        if a == "place_of_worship" or l == "religious":
            kinds.append("worship")
        if w == "riverbank" or l == "basin" or m in {"embankment", "dyke"}:
            kinds.append("river")
        if n == "water" or w in {"riverbank", "dock"} or l in {"basin", "reservoir"}:
            kinds.append("water")
        if l == "port" or tags.get("harbour") not in {None, "no"} or m in {"quay", "pier"}:
            kinds.append("port")
        if l == "construction":
            kinds.append("construction")
        if b == "construction" or tags.get("construction") == "building":
            kinds.append("workStructure")
    elif geometry == "line":
        if n == "coastline":
            kinds.append("water")
        if w in {"river", "canal"} and tags.get("tunnel") != "culvert":
            kinds.append("riverStrip")
        if m in {"embankment", "dyke"} or tags.get("embankment") == "yes" and w:
            kinds.append("river")
        if m in {"quay", "pier"}:
            kinds.append("port")
        if tags.get("railway") == "construction" and tags.get("bridge") not in {None, "no"}:
            kinds.append("workStructure")
        if tags.get("highway") in BLOCK_ROADS and tags.get("tunnel") in {None, "no"}:
            kinds.append("blockRoad")
    return kinds
