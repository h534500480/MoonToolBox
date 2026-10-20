"""功能说明：验证建图坐标裁剪只处理可见点，隐藏原始点在应用与撤销后保持可恢复。"""
import struct
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from app.services.mapping_offline import create_session, edit_session, export_path, preview_session, remove_session, sample_session

DISPLAY = {"budget": 1000, "camera": [0, 0, 0], "radius": 0, "nearShare": .75}


def write_cloud(path, points):
    header = (f"VERSION 0.7\nFIELDS x y z\nSIZE 4 4 4\nTYPE F F F\nCOUNT 1 1 1\n"
              f"WIDTH {len(points)}\nHEIGHT 1\nPOINTS {len(points)}\nDATA binary\n")
    path.write_bytes(header.encode() + b"".join(struct.pack("<fff", *point) for point in points))


def read_cloud(path):
    return list(struct.iter_unpack("<fff", path.read_bytes().split(b"DATA binary\n", 1)[1]))


class MappingClipTest(unittest.TestCase):
    def setUp(self):
        self.session_id, self.session = create_session()
        write_cloud(self.session.current, [(-2, 0, 0), (.1, 0, 0), (.2, 0, 0), (2, 0, 0)])

    def tearDown(self):
        remove_session(self.session_id)

    def test_hidden_points_survive_filtered_preview_apply_and_undo(self):
        spec = {"kind": "voxel", "leaf": 1,
                "selection": {"min": [0, -1, -1], "max": [1, 1, 1]}}
        _, preview = preview_session(self.session_id, spec, DISPLAY)
        self.assertEqual(preview["point_count"], 3)
        edit_session(self.session_id, "apply", DISPLAY)
        points = read_cloud(export_path(self.session_id))
        self.assertEqual(len(points), 3)
        self.assertEqual([point[0] for point in points[:2]], [-2, 2])
        self.assertAlmostEqual(points[2][0], .15, places=5)
        edit_session(self.session_id, "undo", DISPLAY)
        self.assertEqual(len(read_cloud(export_path(self.session_id))), 4)

    def test_invalid_selection_rejected_without_preview(self):
        with self.assertRaisesRegex(RuntimeError, "下界不能大于上界"):
            preview_session(self.session_id, {"kind": "voxel", "leaf": 1,
                "selection": {"min": [2, 0, 0], "max": [1, 1, 1]}}, DISPLAY)
        self.assertIsNone(self.session.preview)

    def test_million_point_budget_keeps_original_xyz_samples(self):
        raw, meta = sample_session(self.session_id, {**DISPLAY, "budget": 1000000})
        self.assertEqual(meta["point_count"], 4)
        self.assertEqual(set(struct.iter_unpack("<fff", raw)), set(read_cloud(self.session.current)))

    def test_progressive_prefix_contains_near_and_far_points(self):
        points = [(i / 10000, 0, 0) for i in range(1000)] + [(10 + i / 10000, 0, 0) for i in range(1000)]
        write_cloud(self.session.current, points)
        raw, _ = sample_session(self.session_id, {**DISPLAY, "budget": 1000, "radius": 1, "nearShare": .5})
        prefix = list(struct.iter_unpack("<fff", raw))[:100]
        self.assertTrue(any(point[0] < 1 for point in prefix))
        self.assertTrue(any(point[0] > 10 for point in prefix))

    def test_view_query_returns_every_original_point_inside_frustum(self):
        matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
        raw, meta = sample_session(self.session_id, {"budget": 1000, "matrix": matrix})
        self.assertEqual(meta["visible_count"], 2)
        self.assertFalse(meta["over_budget"])
        self.assertEqual(list(struct.iter_unpack("<fff", raw)), read_cloud(self.session.current)[1:3])

    def test_view_query_warns_without_returning_partial_cloud(self):
        points = [(i / 10000, 0, 0) for i in range(1001)]
        write_cloud(self.session.current, points)
        matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
        raw, meta = sample_session(self.session_id, {"budget": 1000, "matrix": matrix})
        self.assertEqual(meta["visible_count"], 1001)
        self.assertTrue(meta["over_budget"])
        self.assertEqual(raw, b"")


if __name__ == "__main__":
    unittest.main()
