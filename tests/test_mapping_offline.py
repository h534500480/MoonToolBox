"""功能说明：验证大点云会话对原始 PCD、有限预览与编辑历史的隔离。"""
from pathlib import Path
import shutil
import struct
import unittest
import sys
import base64
import json
import time
import math
import random
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.services.mapping_offline import (
    create_session, edit_session, export_path, get_session, preview_session,
    remove_session, sample_session, start_live_session,
)


FIXTURE = ROOT / "frontend" / "tests" / "fixture-small-map.pcd"
DISPLAY = {"budget": 1000, "camera": [0, 0, 0], "radius": 0, "nearShare": .75}


def test_original_is_not_reduced_by_preview():
    session_id, session = create_session()
    try:
        shutil.copyfile(FIXTURE, session.current)
        data, meta = sample_session(session_id, DISPLAY)
        assert meta["point_count"] == 5
        assert len(data) == 5 * 12
        assert list(struct.unpack("<fff", data[:12])) == [0, 0, 0]
        before = session.current.read_bytes()
        sample, meta = preview_session(session_id, {
            "kind": "box", "min": [0, 0, -1], "max": [.6, .6, 2], "inside": True,
        }, DISPLAY)
        assert meta["point_count"] == 2
        assert len(sample) == 2 * 12
        assert session.current.read_bytes() == before
        _, meta = edit_session(session_id, "apply", DISPLAY)
        assert meta["point_count"] == 2
        assert export_path(session_id).name != "original.pcd"
        _, meta = edit_session(session_id, "undo", DISPLAY)
        assert meta["point_count"] == 5
        _, meta = preview_session(session_id, {
            "kind": "screenPolygon", "polygon": [[-.1, -.1], [1.0, -.1], [1.0, 1.0], [-.1, 1.0]],
            "matrix": [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], "inside": True,
        }, DISPLAY)
        assert meta["point_count"] == 2
    finally:
        remove_session(session_id)


class MappingOfflineTest(unittest.TestCase):
    def test_neighbor_filters_match_brute_force(self):
        generator = random.Random(37)
        points = [(generator.uniform(-2, 2), generator.uniform(-2, 2), generator.uniform(-2, 2))
                  for _ in range(40)] + [(8, 8, 8)]
        points = [struct.unpack("<fff", struct.pack("<fff", *point)) for point in points]
        session_id, session = create_session()
        try:
            count = len(points)
            header = ("VERSION 0.7\nFIELDS x y z\nSIZE 4 4 4\nTYPE F F F\nCOUNT 1 1 1\n"
                      f"WIDTH {count}\nHEIGHT 1\nPOINTS {count}\nDATA binary\n").encode("ascii")
            with session.current.open("wb") as output:
                output.write(header)
                for point in points:
                    output.write(struct.pack("<fff", *point))
            distances = [sorted(math.dist(point, other) for j, other in enumerate(points) if i != j)
                         for i, point in enumerate(points)]
            radius = .9
            expected_radius = [point for point, row in zip(points, distances)
                               if sum(distance <= radius for distance in row) >= 3]
            means = [sum(row[:3]) / 3 for row in distances]
            mean = sum(means) / count
            threshold = mean + math.sqrt(sum((value - mean) ** 2 for value in means) / count)
            expected_sor = [point for point, value in zip(points, means) if value <= threshold]
            for spec, expected in (({"kind": "radius", "radius": radius, "neighbors": 3}, expected_radius),
                                   ({"kind": "sor", "sigma": 1, "neighbors": 3}, expected_sor)):
                data, meta = preview_session(session_id, spec, DISPLAY)
                actual = list(struct.iter_unpack("<fff", data))
                self.assertEqual(meta["point_count"], len(expected))
                self.assertEqual(actual, expected)
                edit_session(session_id, "discard", DISPLAY)
        finally:
            remove_session(session_id)

    def test_full_cloud_radius_and_sor_preview_apply_undo(self):
        session_id, session = create_session()
        try:
            points = [(0, 0, 0), (.1, 0, 0), (0, .1, 0), (10, 10, 10)]
            count = len(points)
            header = ("VERSION 0.7\nFIELDS x y z\nSIZE 4 4 4\nTYPE F F F\nCOUNT 1 1 1\n"
                      f"WIDTH {count}\nHEIGHT 1\nPOINTS {count}\nDATA binary\n").encode("ascii")
            with session.current.open("wb") as output:
                output.write(header)
                for point in points:
                    output.write(struct.pack("<fff", *point))
            original = session.current.read_bytes()
            for spec in ({"kind": "radius", "radius": .2, "neighbors": 2},
                         {"kind": "sor", "sigma": 1, "neighbors": 2}):
                data, meta = preview_session(session_id, spec, DISPLAY)
                self.assertEqual(meta["point_count"], 3)
                self.assertEqual(len(data), 36)
                self.assertEqual(session.current.read_bytes(), original)
                edit_session(session_id, "discard", DISPLAY)
            preview_session(session_id, {"kind": "radius", "radius": .2, "neighbors": 2}, DISPLAY)
            _, meta = edit_session(session_id, "apply", DISPLAY)
            self.assertEqual(meta["point_count"], 3)
            _, meta = edit_session(session_id, "undo", DISPLAY)
            self.assertEqual(meta["point_count"], 4)
        finally:
            remove_session(session_id)

    def test_live_map_invalid_frame_preserves_last_complete_map(self):
        good = {"header": {"frame_id": "world", "stamp": {"sec": 1}}, "width": 1, "height": 1,
                "point_step": 12, "row_step": 12, "is_bigendian": False,
                "fields": [{"name": name, "offset": index * 4, "datatype": 7}
                           for index, name in enumerate("xyz")],
                "data": base64.b64encode(struct.pack("<fff", 1, 2, 3)).decode("ascii")}
        bad = {**good, "header": {"frame_id": "world", "stamp": {"sec": 2}}, "data": "invalid base64"}

        class FakeSocket:
            def __init__(self, invalid):
                self.messages = [good, invalid]

            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def send(self, _message):
                pass

            def recv(self, timeout):
                del timeout
                if len(self.messages) == 1:
                    time.sleep(.1)
                return json.dumps({"op": "publish", "topic": "/cloud", "msg": self.messages.pop(0)})

        restarted = {**good, "header": {"frame_id": "world", "stamp": {"sec": 0}}}
        for mode, invalid, error in [("map", bad, "base64"), ("scan", restarted, "时间倒退")]:
            with patch("app.services.mapping_offline.connect", return_value=FakeSocket(invalid)):
                session_id = start_live_session("ws://127.0.0.1:1", "/cloud", "world", mode)
                try:
                    session = get_session(session_id)
                    session.live_thread.join(timeout=2)
                    self.assertIn(error, session.live_error)
                    data, metadata = sample_session(session_id, DISPLAY)
                    self.assertEqual(metadata["point_count"], 1)
                    self.assertEqual(struct.unpack("<fff", data), (1, 2, 3))
                finally:
                    remove_session(session_id)

    def test_full_resolution_edits(self):
        test_original_is_not_reduced_by_preview()

    def test_more_than_one_million_points_remain_editable(self):
        session_id, session = create_session()
        try:
            count = 1_050_000
            number = f"{count:020d}"
            header = ("VERSION 0.7\nFIELDS x y z\nSIZE 4 4 4\nTYPE F F F\nCOUNT 1 1 1\n"
                      f"WIDTH {number}\nHEIGHT 1\nPOINTS {number}\nDATA binary\n").encode("ascii")
            with session.current.open("wb") as output:
                output.write(header)
                point = struct.pack("<fff", 2, 3, 4)
                for _ in range(105):
                    output.write(point * 10000)
            data, meta = sample_session(session_id, DISPLAY)
            self.assertEqual(meta["point_count"], count)
            self.assertEqual(len(data), 1000 * 12)
            data, meta = preview_session(session_id, {
                "kind": "box", "min": [1, 2, 3], "max": [3, 4, 5], "inside": True,
            }, DISPLAY)
            self.assertEqual(meta["point_count"], count)
            self.assertEqual(len(data), 1000 * 12)
            self.assertEqual(export_path(session_id), session.current)
            data, meta = preview_session(session_id, {
                "kind": "sor", "neighbors": 1, "sigma": 1,
            }, DISPLAY)
            self.assertEqual(meta["point_count"], count)
            self.assertEqual(len(data), 1000 * 12)
            self.assertEqual(export_path(session_id), session.current)
        finally:
            remove_session(session_id)
