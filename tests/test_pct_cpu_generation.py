"""功能说明：用小型 PCD 验证移植的 C++ CPU 层析核心及 pickle 预览兼容性。"""
import pickle
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from app.services import pct_tomogram_jobs as jobs
from app.services import pct_tomogram_worker as worker
from app.services.pct_map_preview import PctMapPreview


class PctCpuGenerationTest(unittest.TestCase):
    def test_cpu_generates_preview_compatible_pickle(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "small.pcd"
            source.write_text(
                "# .PCD v0.7\nVERSION 0.7\nFIELDS x y z\nSIZE 4 4 4\n"
                "TYPE F F F\nCOUNT 1 1 1\nWIDTH 6\nHEIGHT 1\nPOINTS 6\nDATA ascii\n"
                "0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 1 1\n",
                encoding="ascii",
            )
            output = root / "pct" / "tomogram.pickle"
            worker.generate(source, output, {**jobs.DEFAULTS, "backend": "cpu"}, False)
            with output.open("rb") as stream:
                payload = pickle.load(stream)
            self.assertEqual(payload["generation_backend"], "cpu")
            self.assertEqual(payload["data"].shape[0], 5)
            self.assertEqual(payload["frame_id"], "map")
            self.assertTrue(np.isfinite(payload["data"][3]).any(), "CPU 结果应保留有效地表")
            preview = PctMapPreview(str(output), body_height=0.5)
            self.assertGreater(preview.nx * preview.ny, 0)
            process_output = root / "pct" / "subprocess.pickle"
            result = subprocess.run(
                [sys.executable, "-u", str(Path(worker.__file__)), "--pcd", str(source),
                 "--output", str(process_output), "--settings", json.dumps({**jobs.DEFAULTS, "backend": "cpu"})],
                capture_output=True, text=True, timeout=30,
            )
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            self.assertTrue(process_output.is_file())
            with self.assertRaisesRegex(ValueError, "输出已存在"):
                worker.generate(source, output, {**jobs.DEFAULTS, "backend": "cpu"}, False)


if __name__ == "__main__":
    unittest.main()
