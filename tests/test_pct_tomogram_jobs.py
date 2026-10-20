"""功能说明：验证内置 PCT CUDA 任务的启动参数、取消与权限边界。"""
import io
import json
import pickle
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch
from types import ModuleType, SimpleNamespace

import numpy as np

from fastapi import HTTPException
from starlette.requests import Request

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from app.api.routes import _require_pct_generation_access
from app.services import pct_tomogram_jobs as jobs
from app.services import pct_tomogram_worker as worker


class FakeProcess:
    def __init__(self, command, **kwargs):
        self.command = command
        self.settings = json.loads(command[command.index("--settings") + 1])
        self.stdout = io.StringIO("开始生成\nPCT 层析地图已生成\n")
        self.terminated = False

    def wait(self):
        return 0

    def terminate(self):
        self.terminated = True


class RunningProcess(FakeProcess):
    def poll(self):
        return None


class PctJobsTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.source = self.root / "input.pcd"
        self.source.write_bytes(b"fixture")
        jobs._job = None

    def test_starts_integrated_cuda_worker_and_keeps_output_in_module_folder(self):
        values = {"input_pcd": str(self.source), "output_dir": str(self.root / "output_tiles"),
                  "resolution": "0.15"}
        with patch.object(jobs.subprocess, "Popen", FakeProcess):
            result = jobs.start_pct_tomogram(values)
        for _ in range(100):
            if jobs.get_pct_tomogram()["status"] != "running":
                break
            time.sleep(0.01)
        self.assertEqual(jobs.get_pct_tomogram()["status"], "success")
        self.assertEqual(result["output_path"], str(self.root / "output_tiles" / "pct" / "tomogram.pickle"))
        command = jobs._job["process"].command
        self.assertEqual(command[0], sys.executable)
        self.assertEqual(Path(command[2]).name, "pct_tomogram_worker.py")
        self.assertNotIn("--pct-root", command)
        self.assertEqual(jobs._job["process"].settings["resolution"], 0.15)

    def test_invalid_parameters_do_not_launch(self):
        with self.assertRaisesRegex(ValueError, "参数范围"):
            jobs._settings({"kernel_size": "0"})
        with self.assertRaisesRegex(ValueError, "整数"):
            jobs._settings({"max_grid_cells": "1.5"})
        with self.assertRaisesRegex(ValueError, "模式"):
            jobs._settings({"backend": "external"})
        self.assertEqual(jobs._settings({})["backend"], "cpu")

    def test_cancel_only_current_job(self):
        values = {"input_pcd": str(self.source), "output_dir": str(self.root / "output_tiles"),
                  }
        with patch.object(jobs.subprocess, "Popen", RunningProcess), patch.object(jobs.threading.Thread, "start"):
            started = jobs.start_pct_tomogram(values)
            with self.assertRaisesRegex(ValueError, "不存在"):
                jobs.cancel_pct_tomogram("wrong-id")
            canceled = jobs.cancel_pct_tomogram(started["id"])
        self.assertEqual(canceled["status"], "canceled")
        self.assertTrue(jobs._job["process"].terminated)

    def test_lan_generation_needs_https_and_token(self):
        def request(origin):
            return Request({"type": "http", "method": "POST", "path": "/", "scheme": "http",
                            "server": ("127.0.0.1", 8100), "client": ("127.0.0.1", 1234),
                            "headers": [(b"origin", origin.encode())]})
        _require_pct_generation_access(request("http://127.0.0.1:5180"))
        with self.assertRaises(HTTPException):
            _require_pct_generation_access(request("http://10.10.15.3:5180"))
        with self.assertRaises(HTTPException):
            _require_pct_generation_access(request("https://10.10.15.3:5180"))

    def test_integrated_worker_writes_preview_compatible_pickle(self):
        cloud = np.array([[0, 0, 0], [1, 1, 1]], dtype=np.float64)
        open3d = ModuleType("open3d")
        open3d.io = SimpleNamespace(read_point_cloud=lambda _: SimpleNamespace(points=cloud))
        core = ModuleType("pct_cuda.tomogram")

        class FakeTomogram:
            def __init__(self, config):
                self.config = config

            def initMappingEnv(self, center, nx, ny, ns, h0):
                self.shape = (ns, nx, ny)

            def point2map(self, points):
                return (*[np.ones(self.shape, dtype=np.float32) for _ in range(5)], {})

        core.Tomogram = FakeTomogram
        output = self.root / "out" / "pct" / "tomogram.pickle"
        with patch.dict(sys.modules, {"open3d": open3d, "pct_cuda.tomogram": core}):
            worker.generate(self.source, output, {**jobs.DEFAULTS, "backend": "cuda"}, False)
        with output.open("rb") as stream:
            payload = pickle.load(stream)
        self.assertEqual(payload["data"].shape[0], 5)
        self.assertEqual(payload["frame_id"], "map")
        self.assertEqual(payload["generation_backend"], "cuda")
        with self.assertRaisesRegex(ValueError, "输出已存在"):
            with patch.dict(sys.modules, {"open3d": open3d, "pct_cuda.tomogram": core}):
                worker.generate(self.source, output, {**jobs.DEFAULTS, "backend": "cuda"}, False)


if __name__ == "__main__":
    unittest.main()
