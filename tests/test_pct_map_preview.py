"""功能说明：验证 PCT 层析缓存坐标、筛选、射线查询及受限反序列化。"""
import pickle
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from app.services.pct_map_preview import PctMapPreview


class PctMapPreviewTest(unittest.TestCase):
  def test_ground_below_uses_absolute_height_and_nearest_lower_floor(self):
    """层号顺序和预览预算不影响向下查询，负高度也不能回退到零平面。"""
    data = np.full((5, 4, 3, 4), np.nan, dtype=np.float32)
    data[0] = 5
    for layer, height in enumerate([3.2, -1.75, 0.8, np.nan]):
      data[3, layer] = height
    with tempfile.TemporaryDirectory() as folder:
      path = Path(folder) / "floors.pickle"
      path.write_bytes(pickle.dumps({"data": data, "resolution": 0.1, "center": [2, 3]}))
      preview = PctMapPreview(str(path), 0.5)
    preview.build(1)
    for start, ground, layer in [(4, 3.2, 0), (1.3, 0.8, 2), (-1, -1.75, 1), (-1.75, -1.75, 1)]:
      with self.subTest(start=start):
        hit = preview.query_ground_below(2, 3, start)
        self.assertTrue(hit["hit"])
        self.assertAlmostEqual(hit["z"], ground, places=5)
        self.assertAlmostEqual(hit["body_z"], ground + 0.5, places=5)
        self.assertEqual(hit["layer"], layer)
    self.assertFalse(preview.query_ground_below(2, 3, -2)["hit"])
    self.assertFalse(preview.query_ground_below(100, 100, 5)["hit"])
    for invalid in [float("nan"), float("inf")]:
      with self.assertRaises(ValueError):
        preview.query_ground_below(2, 3, invalid)

  def test_layers_and_raycast(self):
    data = np.full((5, 2, 3, 4), np.nan, dtype=np.float32)
    data[0] = 5
    data[3, 0] = 0
    data[3, 1] = -1
    data[0, 0, 1, 2] = 30
    data[4, 0, 1, 2] = 0.1
    with tempfile.TemporaryDirectory() as folder:
      path = Path(folder) / "map.pickle"
      path.write_bytes(pickle.dumps({"data": data, "resolution": 0.1, "center": [2, 3], "frame_id": "map"}))
      preview = PctMapPreview(str(path), 0.5)
    meta = preview.build(100)
    self.assertEqual(meta["shape"], [2, 3, 4])
    self.assertEqual(meta["maps"]["ground"]["points"], 24)
    self.assertEqual(meta["maps"]["traversable"]["points"], 23)
    self.assertEqual(len(preview.clouds["ground"]), 24 * 20)
    hit = preview.raycast([2, 3, 2], [0, 0, -1])
    self.assertTrue(hit["hit"])
    self.assertEqual(hit["z"], 0)
    self.assertEqual(hit["body_z"], 0.5)
    selected = preview.query_cell(2, 3, 1)
    self.assertTrue(selected["hit"])
    self.assertEqual(selected["z"], -1)
    self.assertEqual(selected["body_z"], -0.5)
    self.assertEqual(selected["layer"], 1)
    with self.assertRaisesRegex(ValueError, "层索引无效"):
      preview.query_cell(2, 3, 2)

  def test_rejects_arbitrary_pickle_globals(self):
    class Dangerous:
        def __reduce__(self):
            return eval, ("1 + 1",)

    with tempfile.TemporaryDirectory() as folder:
      path = Path(folder) / "untrusted.pickle"
      path.write_bytes(pickle.dumps(Dangerous()))
      with self.assertRaisesRegex(ValueError, "不允许的 pickle 对象"):
        PctMapPreview(str(path), 0.5)

  def test_float16_cache(self):
    data = np.full((5, 1, 2, 3), np.nan, dtype=np.float16)
    data[0] = 5
    data[3] = 0
    with tempfile.TemporaryDirectory() as folder:
      path = Path(folder) / "float16.pickle"
      path.write_bytes(pickle.dumps({"data": data, "resolution": 0.1, "center": [0, 0]}))
      preview = PctMapPreview(str(path), 0.5)
    self.assertEqual(preview.build(10)["maps"]["traversable"]["points"], 6)

  def test_configurable_preview_budget_keeps_full_grid(self):
    data = np.full((5, 1, 40, 40), np.nan, dtype=np.float32)
    data[0] = 5
    data[3] = 0
    with tempfile.TemporaryDirectory() as folder:
      path = Path(folder) / "budget.pickle"
      path.write_bytes(pickle.dumps({"data": data, "resolution": 0.1, "center": [0, 0]}))
      preview = PctMapPreview(str(path), 0.5)
    limited = preview.build(1000)
    self.assertEqual(limited["max_points_per_kind"], 1000)
    self.assertEqual(limited["maps"]["ground"]["points"], 1000)
    expanded = preview.build(2000)
    self.assertEqual(expanded["maps"]["ground"]["points"], 1600)
    self.assertTrue(preview.query_cell(1.9, 1.9, 0)["hit"])
    with self.assertRaisesRegex(ValueError, "预览点数"):
      preview.build(1000001)

  def test_numpy_numeric_scalar_metadata(self):
    data = np.full((5, 1, 2, 2), np.nan, dtype=np.float32)
    data[0] = 5
    data[3] = 0
    with tempfile.TemporaryDirectory() as folder:
      path = Path(folder) / "scalar-metadata.pickle"
      path.write_bytes(pickle.dumps({
        "data": data, "resolution": np.float64(0.1),
        "center": [np.float32(1.0), np.int64(2)], "slice_h0": np.float32(0.0),
      }))
      preview = PctMapPreview(str(path), 0.5)
    self.assertEqual(preview.build(10)["maps"]["ground"]["points"], 4)
    self.assertEqual(preview.resolution, 0.1)
    np.testing.assert_allclose(preview.center, [1, 2])

  def test_rejects_object_numpy_scalar(self):
    class ObjectScalar:
      def __reduce__(self):
        return np.core.multiarray.scalar, (np.dtype("O"), b"12345678")

    with tempfile.TemporaryDirectory() as folder:
      path = Path(folder) / "object-scalar.pickle"
      path.write_bytes(pickle.dumps({"data": ObjectScalar()}))
      with self.assertRaisesRegex(ValueError, "不受支持的 NumPy 标量"):
        PctMapPreview(str(path), 0.5)


if __name__ == "__main__":
  unittest.main()
