"""功能说明：验证 PCT 全量编辑按类别回写，并在导出时保持五通道结构。"""
import pickle
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from app.services import mapping_pct
from app.services.mapping_offline import CLI, _pcd_header
from app.services.pct_map_preview import PctMapPreview


class PctMappingTests(unittest.TestCase):
    def setUp(self):
        self.workspace = tempfile.TemporaryDirectory()
        self.root = Path(self.workspace.name)
        self.patch_root = patch.object(mapping_pct, "SESSION_ROOT", self.root)
        self.patch_root.start()
        data = np.full((5, 1, 3, 3), np.nan, dtype=np.float32)
        data[0] = 0
        data[3, 0, 1, 1] = 1
        data[4, 0, 1, 1] = 3
        data[0, 0, 1, 1] = 4
        data[3, 0, 2, 1] = 1.2
        data[4, 0, 2, 1] = 3
        data[0, 0, 2, 1] = 35
        source = self.root / "source.pickle"
        with source.open("wb") as stream:
            pickle.dump({"data": data, "resolution": 1.0, "center": np.array([0., 0.]), "frame_id": "map"}, stream)
        self.session_id = mapping_pct.import_pct(source)

    def tearDown(self):
        mapping_pct.remove_pct(self.session_id)
        self.patch_root.stop()
        self.workspace.cleanup()

    def test_high_cost_repair_keeps_category(self):
        def repair(args):
            source = Path(args[args.index("--input") + 1])
            target = Path(args[args.index("--output") + 1])
            with source.open("rb") as stream:
                while stream.readline().strip() != b"DATA binary":
                    pass
                original = stream.read()
            with target.open("wb") as stream:
                stream.write(_pcd_header(2))
                stream.write(original)
                stream.write(np.array([0, 1, 1.1], dtype="<f4").tobytes())
            return {"point_count": 2}

        with patch.object(mapping_pct, "_run", side_effect=repair):
            mapping_pct.preview_pct(self.session_id, "blocked",
                                    {"kind": "box", "min": [-10, -10, -10], "max": [10, 10, 10], "inside": True})
        payload, meta = mapping_pct.sample_pct(self.session_id, {"displayVoxel": 2})
        self.assertTrue(payload)
        self.assertTrue(meta["preview"])
        mapping_pct.edit_pct(self.session_id, "apply")
        with mapping_pct.export_pct(self.session_id).open("rb") as stream:
            exported = pickle.load(stream)["data"]
        self.assertEqual(exported.shape, (5, 1, 3, 3))
        self.assertEqual(float(exported[0, 0, 2, 1]), 35)
        self.assertGreater(float(exported[0, 0, 1, 2]), 20)
        self.assertEqual(float(exported[3, 0, 1, 1]), 1)
        self.assertEqual(float(exported[1, 0, 1, 2]),
                         float(exported[0, 0, 2, 2] - exported[0, 0, 0, 2]))
        reloaded = PctMapPreview(str(mapping_pct.export_pct(self.session_id)), .5)
        reloaded.build(100)
        self.assertEqual(reloaded.data.shape, (5, 1, 3, 3))

    def test_cross_category_collision_rejected(self):
        def collision(args):
            target = Path(args[args.index("--output") + 1])
            with target.open("wb") as stream:
                stream.write(_pcd_header(1))
                stream.write(np.array([0, 0, 1.2], dtype="<f4").tobytes())
            return {"point_count": 1}

        with patch.object(mapping_pct, "_run", side_effect=collision):
            with self.assertRaisesRegex(ValueError, "全部命中其他地表类别"):
                mapping_pct.preview_pct(self.session_id, "blocked",
                                        {"kind": "voxel", "leaf": .2})
        self.assertIsNone(mapping_pct._session(self.session_id).preview)

    def test_partial_collision_skips_other_category_and_reports_count(self):
        def repair(args):
            source = Path(args[args.index("--input") + 1])
            target = Path(args[args.index("--output") + 1])
            with source.open("rb") as stream:
                while stream.readline().strip() != b"DATA binary":
                    pass
                original = stream.read()
            with target.open("wb") as stream:
                stream.write(_pcd_header(3))
                stream.write(original)
                stream.write(np.array([0, 0, 1.2, 0, 1, 1.1], dtype="<f4").tobytes())
            return {"point_count": 3}

        with patch.object(mapping_pct, "_run", side_effect=repair):
            mapping_pct.preview_pct(self.session_id, "blocked", {"kind": "voxel", "leaf": .2})
        _, meta = mapping_pct.sample_pct(self.session_id, {})
        self.assertEqual(meta["preview_conflicts"], 1)
        mapping_pct.edit_pct(self.session_id, "apply")
        with mapping_pct.export_pct(self.session_id).open("rb") as stream:
            exported = pickle.load(stream)["data"]
        self.assertEqual(float(exported[0, 0, 1, 1]), 4)
        self.assertEqual(float(exported[0, 0, 2, 1]), 35)
        self.assertGreater(float(exported[0, 0, 1, 2]), 20)

    def test_float16_cache_keeps_dtype(self):
        source = self.root / "half.pickle"
        data = np.load(mapping_pct._session(self.session_id).current).astype(np.float16)
        with source.open("wb") as stream:
            pickle.dump({"data": data, "resolution": 1.0, "center": np.array([0., 0.]), "frame_id": "map"}, stream)
        half_id = mapping_pct.import_pct(source)
        try:
            with mapping_pct.export_pct(half_id).open("rb") as stream:
                self.assertEqual(pickle.load(stream)["data"].dtype, np.float16)
        finally:
            mapping_pct.remove_pct(half_id)

    @unittest.skipUnless(CLI.is_file(), "本机未编译 mapping_edit_cli")
    def test_existing_filter_cli_preserves_cost(self):
        mapping_pct.preview_pct(self.session_id, "blocked", {"kind": "voxel", "leaf": .1})
        mapping_pct.edit_pct(self.session_id, "apply")
        with mapping_pct.export_pct(self.session_id).open("rb") as stream:
            data = pickle.load(stream)["data"]
        self.assertEqual(float(data[0, 0, 2, 1]), 35)
        self.assertEqual(float(data[3, 0, 1, 1]), 1)

    @unittest.skipUnless(CLI.is_file(), "本机未编译 mapping_edit_cli")
    def test_voxel_uses_source_cell_instead_of_cross_category_centroid(self):
        source = self.root / "voxel-overlap.pickle"
        data = np.full((5, 1, 5, 3), np.nan, dtype=np.float32)
        data[0] = 0
        data[3, 0, 2, 1] = 1
        data[0, 0, 2, 1] = 35
        data[3, 0, 4, 1] = 1
        data[0, 0, 4, 1] = 35
        data[3, 0, 3, 1] = 1
        data[0, 0, 3, 1] = 4
        with source.open("wb") as stream:
            pickle.dump({"data": data, "resolution": 1.0, "center": np.array([0., 0.]), "frame_id": "map"}, stream)
        session_id = mapping_pct.import_pct(source)
        try:
            mapping_pct.preview_pct(session_id, "blocked", {"kind": "voxel", "leaf": 10})
            mapping_pct.edit_pct(session_id, "apply")
            with mapping_pct.export_pct(session_id).open("rb") as stream:
                exported = pickle.load(stream)["data"]
            self.assertEqual(float(exported[0, 0, 3, 1]), 4)
            self.assertEqual(np.count_nonzero(np.isfinite(exported[3, 0])), 2)
        finally:
            mapping_pct.remove_pct(session_id)

    def test_all_layers_processed_without_mixing(self):
        source = self.root / "two-layers.pickle"
        original = np.load(mapping_pct._session(self.session_id).current)
        data = np.concatenate([original, original.copy()], axis=1)
        data[3, 1, 2, 1] = 6.2
        data[4, 1, 2, 1] = 8
        data[0, 1, 2, 1] = 42
        with source.open("wb") as stream:
            pickle.dump({"data": data, "resolution": 1.0, "center": np.array([0., 0.]), "frame_id": "map"}, stream)
        session_id = mapping_pct.import_pct(source)

        def passthrough(args):
            source_path = Path(args[args.index("--input") + 1])
            target_path = Path(args[args.index("--output") + 1])
            target_path.write_bytes(source_path.read_bytes())
            return {"point_count": 1}

        try:
            with patch.object(mapping_pct, "_run", side_effect=passthrough) as run:
                mapping_pct.preview_pct(session_id, "blocked", {"kind": "voxel", "leaf": .1})
            self.assertEqual(run.call_count, 2)
            mapping_pct.edit_pct(session_id, "apply")
            with mapping_pct.export_pct(session_id).open("rb") as stream:
                exported = pickle.load(stream)["data"]
            self.assertEqual(float(exported[0, 0, 2, 1]), 35)
            self.assertAlmostEqual(float(exported[3, 0, 2, 1]), 1.2, places=5)
            self.assertEqual(float(exported[0, 1, 2, 1]), 42)
            self.assertAlmostEqual(float(exported[3, 1, 2, 1]), 6.2, places=5)
        finally:
            mapping_pct.remove_pct(session_id)

    def test_later_layer_failure_keeps_previous_preview(self):
        source = self.root / "rollback-layers.pickle"
        original = np.load(mapping_pct._session(self.session_id).current)
        data = np.concatenate([original, original.copy()], axis=1)
        with source.open("wb") as stream:
            pickle.dump({"data": data, "resolution": 1.0, "center": np.array([0., 0.]), "frame_id": "map"}, stream)
        session_id = mapping_pct.import_pct(source)
        calls = 0

        def fail_second(args):
            nonlocal calls
            calls += 1
            if calls == 2:
                raise RuntimeError("第二层处理失败")
            source_path = Path(args[args.index("--input") + 1])
            Path(args[args.index("--output") + 1]).write_bytes(source_path.read_bytes())
            return {"point_count": 1}

        try:
            with patch.object(mapping_pct, "_run", side_effect=fail_second):
                with self.assertRaisesRegex(RuntimeError, "第二层处理失败"):
                    mapping_pct.preview_pct(session_id, "blocked", {"kind": "voxel", "leaf": .1})
            session = mapping_pct._session(session_id)
            self.assertIsNone(session.preview)
            self.assertTrue(np.array_equal(np.load(session.current), data, equal_nan=True))
        finally:
            mapping_pct.remove_pct(session_id)


if __name__ == "__main__":
    unittest.main()
