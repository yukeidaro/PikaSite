import unittest

import numpy as np
from PIL import Image
import shapely
from shapely.geometry import box, GeometryCollection

from corridor_open import classify_photo, cut_open, open_parts, open_sources


class OpenLandTests(unittest.TestCase):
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


if __name__ == "__main__":
    unittest.main()
