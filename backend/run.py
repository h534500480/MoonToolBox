import os
import sys
from pathlib import Path

import uvicorn


if __name__ == "__main__":
    backend_dir = Path(__file__).resolve().parent
    sys.path.insert(0, str(backend_dir))
    reload_enabled = os.environ.get("ROS_TOOL_RELOAD", "0").lower() in {"1", "true", "yes", "on"}
    host = os.environ.get("ROS_TOOL_HOST", "0.0.0.0")
    port = int(os.environ.get("ROS_TOOL_PORT", "8000"))
    uvicorn.run("app.main:app", host=host, port=port, reload=reload_enabled)
