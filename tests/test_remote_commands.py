"""功能说明：验证远程命令的输入边界、来源限制和会话中断逻辑。"""

import asyncio
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace


sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from app.api.remote_commands import _lan_browser_origin, _local_browser_origin, _parse_request, _stop_process


class RemoteCommandValidationTest(unittest.TestCase):
    def test_request_requires_password_and_command(self):
        valid = {
            "host": "10.10.15.3", "port": 22, "username": "jetson",
            "password": "example", "command": "ros2 topic list", "initCommand": "",
        }
        self.assertEqual(_parse_request(valid)[0], "10.10.15.3")
        self.assertEqual(_parse_request({**valid, "initCommand": "source /opt/ros/humble/setup.bash\nsource ~/robot_ws/install/setup.bash"})[-1],
                         "source /opt/ros/humble/setup.bash\nsource ~/robot_ws/install/setup.bash")
        for key, replacement in (("password", ""), ("command", ""), ("port", 0)):
            with self.subTest(key=key), self.assertRaises(ValueError):
                _parse_request({**valid, key: replacement})

    def test_remote_page_origin_is_rejected(self):
        local = SimpleNamespace(headers={"origin": "http://127.0.0.1:5180"}, url="ws://127.0.0.1:8100/api/remote-command/ws", client=SimpleNamespace(host="127.0.0.1"))
        self.assertTrue(_local_browser_origin(local))
        self.assertFalse(_local_browser_origin(SimpleNamespace(headers=local.headers, url="ws://10.10.15.3:8100/api/remote-command/ws", client=local.client)))
        self.assertFalse(_local_browser_origin(SimpleNamespace(headers={"origin": "http://10.10.15.3:5180"}, url=local.url, client=local.client)))
        self.assertFalse(_local_browser_origin(SimpleNamespace(headers={}, url=local.url, client=local.client)))
        self.assertFalse(_local_browser_origin(SimpleNamespace(headers=local.headers, url=local.url, client=SimpleNamespace(host="10.10.15.24"))))

    def test_lan_origin_requires_same_host_and_tls(self):
        secure = SimpleNamespace(headers={"origin": "https://10.10.15.3"}, url="wss://10.10.15.3/api/remote-command/ws")
        self.assertTrue(_lan_browser_origin(secure))
        self.assertFalse(_lan_browser_origin(SimpleNamespace(headers=secure.headers, url="ws://10.10.15.3/api/remote-command/ws")))
        self.assertFalse(_lan_browser_origin(SimpleNamespace(headers={"origin": "https://other.local"}, url=secure.url)))


class RemoteCommandStopTest(unittest.IsolatedAsyncioTestCase):
    async def test_stop_sends_interrupt_to_pty(self):
        done = asyncio.Event()

        class Input:
            def __init__(self):
                self.writes = []

            def write(self, value):
                self.writes.append(value)
                done.set()

        class Process:
            exit_status = None

            def __init__(self):
                self.stdin = Input()
                self.closed = False

            async def wait(self):
                await done.wait()

            def close(self):
                self.closed = True

        process = Process()
        await _stop_process(process)
        self.assertEqual(process.stdin.writes, ["\x03"])
        self.assertFalse(process.closed)


if __name__ == "__main__":
    unittest.main()
