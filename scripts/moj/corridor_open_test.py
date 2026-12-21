import unittest

import numpy as np
from PIL import Image
import shapely
from shapely.geometry import box, GeometryCollection, LineString, Point

from corridor_open import classify_photo, cut_open, open_parts, open_sources
from corridor_power import land_kind, properties
from corridor_screen import same_block, school_evidence
from corridor_tags import screening_tags


class OpenLandTests(unittest.TestCase):
    def test_material_clutter_is_not_inferred_on_plain_soil_or_asphalt(self):
        soil = np.full((256, 256, 3), (146, 129, 108), dtype=np.uint8)
        road = np.full((256, 256, 3), 100, dtype=np.uint8)
        def signal(rgb):
            return np.count_nonzero(classify_photo(Image.fromarray(rgb)) & 16)
        self.assertEqual(signal(soil), 0)
        for y in range(20, 230, 22):
            for x in range(20, 230, 22):
                soil[y:y + 6, x:x + 6] = 206
                road[y:y + 6, x:x + 6] = 206
        self.assertGreater(signal(soil), 3000)
        self.assertEqual(signal(road), 0)

    def test_distinguishes_mapped_traction_and_freight_without_retaining_operator_names(self):
        for tagging in ({"substation": "traction"}, {"operator": "JR"}, {"name": "鉄道変電所"}):
            self.assertEqual(properties({"power": "substation", **tagging}),
                             {"power": "substation", "substationKind": "traction"})
        self.assertEqual(properties({"power": "substation", "voltage": "6600"}).get("substationKind"), "grid")
        self.assertEqual(land_kind({"railway": "yard", "operator": "freight"}), "freight")
        self.assertIsNone(land_kind({"railway": "yard"}))

    def test_cuts_obstacles_and_keeps_parking_separate(self):
        zoning = box(0, 0, 160, 80)
        rail = box(74, -3, 86, 83)
        buildings = [box(18, 16, 31, 30).buffer(3), box(42, 15, 55, 31).buffer(3)]
        road = box(104, 39, 164, 47)
        water = box(143, 0, 162, 80)
        obstacles = [*buildings, road, water]
        parking = box(0, 42, 74, 80)
        pieces = list(cut_open(zoning, rail, shapely.STRtree(obstacles), {"parking": parking}))
        self.assertGreaterEqual(len(pieces), 2)
        self.assertEqual(sum(tag == "parking" for _, tag in pieces), 1)
        for piece, tag in pieces:
            self.assertGreaterEqual(piece.area, 1000)
            self.assertTrue(zoning.covers(piece))
            for blocked in [*obstacles, rail]:
                self.assertLess(piece.intersection(blocked).area, 1)
            self.assertTrue(parking.covers(piece) if tag == "parking" else piece.intersection(parking).area < 1)

    def test_discards_narrow_components_and_breaks_thin_necks(self):
        thin = box(0, -20, 200, -12)
        dumbbell = shapely.union_all([box(0, 0, 45, 45), box(75, 0, 120, 45), box(45, 20, 75, 26)])
        parts = list(open_parts(GeometryCollection([thin, dumbbell])))
        self.assertEqual(len(parts), 2)
        self.assertTrue(all(p.area > 1000 and p.bounds[1] >= 0 for p in parts))

    def test_railway_land_is_separate_and_only_yards_keep_wide_track_gaps(self):
        band = box(0, 0, 200, 90)
        railway = [(box(0, 0, 80, 90), {"railwayArea": "railway"}),
                   (box(120, 0, 200, 90), {"railwayArea": "yard"})]
        track = shapely.union_all([box(0, 10, 200, 22), box(0, 46, 200, 58)])
        envelope = box(0, 10, 200, 58)
        sources = list(open_sources(band, band, track, envelope, railway))
        self.assertTrue(sources[0][0].equals(box(80, 0, 120, 90)))
        for geometry, label, barrier in sources[1:]:
            parts = list(cut_open(geometry, barrier, shapely.STRtree([]), {}))
            self.assertTrue(any(part.bounds[1] >= 58 for part, _ in parts))
            self.assertTrue(all(part.intersection(track).area == 0 for part, _ in parts))
            self.assertEqual(any(part.bounds[3] <= 46 for part, _ in parts), label["railwayArea"] == "yard")

    def test_the_photo_heuristic_separates_neutral_pavement_and_bright_uniform_pixels(self):
        data = np.zeros((256, 256, 3), dtype=np.uint8)
        data[:, :64] = (70, 130, 65)
        data[:, 64:128] = (155, 111, 80)
        data[:, 128:192] = (100, 105, 107)
        data[:, 192:] = (205, 200, 198)
        image = classify_photo(Image.fromarray(data))
        self.assertEqual([int(image[100, x]) for x in (32, 96, 160, 224)], [1, 2, 3, 4])

    def test_looks_for_compact_contrast_on_asphalt_and_gray_gravel_texture(self):
        data = np.full((256, 256, 3), 100, dtype=np.uint8)
        data[36:42, 39:43] = 178
        data[96:102, 119:123] = 25
        data[150:152, 10:140] = 190
        yy, xx = np.indices((60, 60))
        data[190:250, 170:230] = (144 + 8 * ((yy + xx) % 2 * 2 - 1))[..., None]
        classes = classify_photo(Image.fromarray(data))
        self.assertEqual(classes[38, 41], 8)
        self.assertEqual(classes[98, 121], 8)
        self.assertNotEqual(classes[151, 60], 8)
        self.assertEqual(classes[211, 210], 7)


    def test_infers_school_from_nearby_building_only_on_same_side_of_public_road(self):
        yard, opposite = box(55, 10, 90, 60), box(55, -65, 90, -15)
        school, point = box(20, 10, 45, 50), Point(31, 30)
        grounds = shapely.STRtree([])
        buildings = shapely.STRtree([school])
        [(anchor, reach)] = school_evidence([point], grounds, [], buildings)
        self.assertTrue(anchor.equals(school))
        barriers = shapely.STRtree([LineString([(0, 0), (100, 0)])])
        self.assertLess(yard.distance(anchor), reach)
        self.assertLess(opposite.distance(anchor), reach)
        self.assertTrue(same_block(yard, anchor, barriers))
        self.assertFalse(same_block(opposite, anchor, barriers))
        self.assertEqual(school_evidence([point], shapely.STRtree([box(0, 0, 90, 90)]), [], buildings), [])

    def test_distinguishes_school_buildings_and_waterfront_lines_from_grounds(self):
        self.assertEqual(screening_tags({"amenity": "school", "building": "yes"}, "area"), ["schoolBuilding"])
        self.assertEqual(screening_tags({"landuse": "education"}, "area"), ["school"])
        self.assertEqual(screening_tags({"man_made": "quay"}, "line"), ["port"])
        self.assertEqual(screening_tags({"waterway": "river", "tunnel": "culvert"}, "line"), [])


if __name__ == "__main__":
    unittest.main()
