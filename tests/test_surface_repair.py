"""功能说明：用真实 C++ 工具验证平面补点、四角插值、源点保留及预览撤销。"""
import copy
import math
import struct
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from app.services.mapping_offline import create_session, remove_session, preview_session, edit_session, export_path
from app.services.surface_repair import repair_arguments

DISPLAY = {"budget": 1000, "camera": [0, 0, 0], "radius": 0, "nearShare": .75}
MATRIX = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]


def write_cloud(path, points):
    header = f"VERSION 0.7\nFIELDS x y z\nSIZE 4 4 4\nTYPE F F F\nCOUNT 1 1 1\nWIDTH {len(points)}\nHEIGHT 1\nPOINTS {len(points)}\nDATA binary\n"
    path.write_bytes(header.encode() + b"".join(struct.pack("<fff", *p) for p in points))


def read_cloud(path):
    data = path.read_bytes().split(b"DATA binary\n", 1)[1]
    return list(struct.iter_unpack("<fff", data))


class SurfaceRepairTest(unittest.TestCase):
    def setUp(self):
        self.id, self.session = create_session()
        self.points = [(i / 10, j / 10, .1 * i / 10 + .2 * j / 10 + .03)
                       for i in range(-8, 9) for j in range(-8, 9)]
        self.points += [(0, 0, -.4), (.1, .1, .4)]
        write_cloud(self.session.current, self.points)
        self.original = read_cloud(self.session.current)
        self.before = self.session.current.read_bytes()
        self.spec = {"kind": "surfaceRepair", "method": "fit", "spacing": .04, "tolerance": .01,
                     "boundary": [[-.6, -.6], [.6, -.6], [.6, .6], [-.6, .6]], "corners": [],
                     "reference": {"matrix": MATRIX, "polygon": [[-1, -1], [1, -1], [1, 1], [-1, 1]]},
                     "zRange": [-.3, .3], "exclusions": []}

    def tearDown(self):
        remove_session(self.id)

    def test_plane_source_preservation_and_history(self):
        data, meta = preview_session(self.id, self.spec, DISPLAY)
        self.assertGreater(meta["repair"]["added"], 100)
        self.assertGreater(meta["repair"]["inlier_ratio"], .99)
        self.assertLess(meta["repair"]["rmse"], 1e-6)
        self.assertEqual(self.before, self.session.current.read_bytes())
        points = read_cloud(self.session.preview)
        self.assertEqual(points[:len(self.original)], self.original)
        for x, y, z in points[len(self.original):]:
            self.assertAlmostEqual(z, .1*x+.2*y+.03, places=5)
        self.assertEqual(len(data) % 12, 0)
        self.assertGreater(meta["added_preview_count"], 0)
        edit_session(self.id, "apply", DISPLAY)
        self.assertEqual(read_cloud(export_path(self.id)), points)
        edit_session(self.id, "undo", DISPLAY)
        self.assertEqual(read_cloud(export_path(self.id)), self.original)
        edit_session(self.id, "redo", DISPLAY)
        self.assertEqual(read_cloud(export_path(self.id)), points)

    def test_visible_cloud_samples_select_layer_without_manual_height(self):
        upper = list(self.points[:289])
        lower = [(x, y, z - 1) for x, y, z in upper]
        write_cloud(self.session.current, upper + lower)
        self.spec.pop("zRange")
        self.spec["reference"] = {"samples": [[-.5, -.5, -.045], [0, 0, .03], [.5, .5, .105]]}
        self.spec["referenceRadius"] = .25
        _, meta = preview_session(self.id, self.spec, DISPLAY)
        self.assertGreater(meta["repair"]["support"], 20)
        self.assertGreater(meta["repair"]["inlier_ratio"], .99)
        for x, y, z in read_cloud(self.session.preview)[len(upper + lower):]:
            self.assertAlmostEqual(z, .1*x+.2*y+.03, places=5)

    def test_single_real_point_fits_local_plane(self):
        self.spec.pop("zRange")
        self.spec["reference"] = {"samples": [[0, 0, .03]]}
        self.spec["referenceRadius"] = .35
        _, meta = preview_session(self.id, self.spec, DISPLAY)
        self.assertGreater(meta["repair"]["support"], 20)
        self.assertGreater(meta["repair"]["inlier_ratio"], .9)

    def test_quad_and_exclusion_only_affect_added_points(self):
        self.spec.update(method="quad", corners=[[-.6, -.6, .5], [.6, -.6, .6], [.6, .6, .9], [-.6, .6, .55]],
                         exclusions=[[[-.2, -.2], [.2, -.2], [.2, .2], [-.2, .2]]])
        _, meta = preview_session(self.id, self.spec, DISPLAY)
        points = read_cloud(self.session.preview)
        self.assertEqual(points[:len(self.original)], self.original)
        added = points[len(self.original):]
        self.assertTrue(added)
        self.assertFalse(any(-.19 < x < .19 and -.19 < y < .19 for x, y, z in added))
        self.assertTrue(any(abs(z-.9) < 1e-5 for x, y, z in added))
        self.assertEqual(meta["repair"]["support"], 0)

    def test_no_reference_support_refuses_without_changing_source(self):
        self.spec["zRange"] = [2, 3]
        with self.assertRaises(RuntimeError):
            preview_session(self.id, self.spec, DISPLAY)
        self.assertIsNone(self.session.preview)
        self.assertEqual(self.session.current.read_bytes(), self.before)

    def test_bad_geometry_and_budget_refused(self):
        for boundary in ([[0, 0], [1, 1], [0, 1], [1, 0]], [[0, 0], [100, 0], [100, 100], [0, 100]]):
            with self.subTest(boundary=boundary):
                self.spec["boundary"] = boundary
                with self.assertRaises(RuntimeError):
                    preview_session(self.id, self.spec, DISPLAY)
                self.assertEqual(self.session.current.read_bytes(), self.before)

    def test_rejected_preview_keeps_previous_valid_preview(self):
        _, meta = preview_session(self.id, self.spec, DISPLAY)
        before = self.session.preview.read_bytes()
        self.spec["zRange"] = [3, 4]
        with self.assertRaises(RuntimeError):
            preview_session(self.id, self.spec, DISPLAY)
        self.assertEqual(self.session.preview.read_bytes(), before)
        self.assertEqual(self.session.repair, meta["repair"])
        _, meta = edit_session(self.id, "discard", DISPLAY)
        self.assertFalse(meta["preview"])
        self.assertEqual(meta["added_preview_count"], 0)

    def test_parameters_reject_nonfinite_and_wrong_shapes(self):
        for key, value in (("spacing", True), ("spacing", 0), ("tolerance", math.nan), ("zRange", [1, 0]),
                           ("boundary", [[0, 0], [1, 1]]), ("exclusions", [None])):
            spec = copy.deepcopy(self.spec)
            spec[key] = value
            with self.subTest(key=key, value=value), self.assertRaises(RuntimeError):
                repair_arguments(spec)
        for samples, radius in (([], .3),
                                ([[0, 0, 0], [1, 0, 0], [0, 1, 0]], 0),
                                ([[0, 0, 0], [1, 0, 0], [0, 1, math.nan]], .3)):
            spec = copy.deepcopy(self.spec)
            spec.pop("zRange")
            spec["reference"] = {"samples": samples}
            spec["referenceRadius"] = radius
            with self.subTest(samples=samples, radius=radius), self.assertRaises(RuntimeError):
                repair_arguments(spec)


if __name__ == "__main__":
    unittest.main()
