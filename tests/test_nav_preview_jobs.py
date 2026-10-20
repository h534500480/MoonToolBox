"""功能说明：验证导航预览后台任务的进度、结果与取消语义。"""
import pickle
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from app.services.nav_offline_map import NAV_PCD_PREVIEW_CLI, preview_nav_offline_map
from app.services import nav_offline_map
from app.services.nav_preview_jobs import cancel_preview, get_preview, start_preview
from app.api.routes import (get_nav_preview_result, get_nav_preview_layer,
                            activate_nav_preview_layer, _current_pct_map)


def wait_for_state(job_id, expected, timeout=5):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        job = get_preview(job_id)
        if job.snapshot()["state"] in expected:
            return job
        time.sleep(0.02)
    raise AssertionError(f"预览任务未进入目标状态：{get_preview(job_id).snapshot()}")


class NavPreviewJobsTest(unittest.TestCase):
    def test_pct_progress_and_result(self):
        data = np.full((5, 1, 20, 20), np.nan, dtype=np.float32)
        data[0] = 5
        data[3] = 0
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "map.pickle"
            path.write_bytes(pickle.dumps({"data": data, "resolution": 0.1, "center": [0, 0]}))
            started = start_preview("pct", {"path": str(path), "max_points": 1000})
            job = wait_for_state(started["id"], {"done", "failed"})
        self.assertEqual(job.state, "done", job.error)
        self.assertEqual(job.percent, 95)
        self.assertEqual(job.result[1]["maps"]["ground"]["points"], 400)
        metadata = get_nav_preview_result(job.id)
        self.assertEqual(metadata["session"], job.id)
        self.assertEqual(len(get_nav_preview_layer(job.id, "ground").body), 400 * 20)
        self.assertEqual(activate_nav_preview_layer(job.id)["session"], job.id)
        self.assertIs(_current_pct_map(job.id), job.result[0])

    def test_cancel_discards_pct_result(self):
        entered = threading.Event()
        release = threading.Event()

        class SlowPreview:
            def __init__(self, _path, _height, progress):
                entered.set()
                release.wait(2)
                progress("读取完成", 20)

            def build(self, _points, _layer, _progress):
                return {}

        with patch("app.services.nav_preview_jobs.PctMapPreview", SlowPreview):
            started = start_preview("pct", {"path": "unused"})
            self.assertTrue(entered.wait(2))
            cancel_preview(started["id"])
            release.set()
            job = wait_for_state(started["id"], {"canceled"})
        self.assertIsNone(job.result)

    @unittest.skipUnless(NAV_PCD_PREVIEW_CLI.exists(), "需先编译 nav_pcd_preview_cli")
    def test_pcd_scan_reports_actual_points(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "map.pcd"
            points = [f"{index * 0.1} 0 0" for index in range(120)]
            path.write_text("VERSION 0.7\nFIELDS x y z\nSIZE 4 4 4\nTYPE F F F\n"
                            "COUNT 1 1 1\nWIDTH 120\nHEIGHT 1\nPOINTS 120\nDATA ascii\n"
                            + "\n".join(points), encoding="ascii")
            stages = []
            result = preview_nav_offline_map(str(path), progress=lambda stage, percent: stages.append((stage, percent)))
            previous_cache = nav_offline_map._OCCUPANCY_CACHE

            def cancel_before_commit(_stage, percent):
                if percent == 95:
                    raise RuntimeError("模拟用户取消")

            with self.assertRaisesRegex(RuntimeError, "模拟用户取消"):
                preview_nav_offline_map(str(path), progress=cancel_before_commit)
            self.assertIs(nav_offline_map._OCCUPANCY_CACHE, previous_cache)
            started = start_preview("pcd", {"pcd_path": str(path)})
            job = wait_for_state(started["id"], {"done", "failed"})
        self.assertEqual(result["pcd"]["input_points"], 120)
        self.assertTrue(any("120 / 120" in stage for stage, _ in stages))
        self.assertEqual(job.state, "done", job.error)
        self.assertEqual(get_nav_preview_result(job.id)["pcd"]["input_points"], 120)
        self.assertIs(nav_offline_map._OCCUPANCY_CACHE, previous_cache)
        activate_nav_preview_layer(job.id)
        self.assertIs(nav_offline_map._OCCUPANCY_CACHE, job.result[1])


if __name__ == "__main__":
    unittest.main()
