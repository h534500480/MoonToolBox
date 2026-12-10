# 功能说明：创建本地 Web 后端并挂载前端静态资源，提供工具 API 与发行包页面入口。

from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles

from app.api.routes import router


app = FastAPI(title="TreeMoonBox Backend", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(router, prefix="/api")

ROOT_DIR = Path(__file__).resolve().parents[2]
FRONTEND_DIST = (ROOT_DIR / "frontend" / "dist").resolve()
FAVICON_PATHS = (
    ROOT_DIR / "MoonToolBox.ico",
    ROOT_DIR / "assets" / "icons" / "runtime" / "setup.ico",
    ROOT_DIR / "assets" / "icons" / "runtime" / "moontoolbox.ico",
)


@app.middleware("http")
async def prevent_cached_html(request: Request, call_next):
    """前端入口禁止缓存，避免旧发行包的 HTML 继续引用过期 JS 造成黑屏。"""
    response = await call_next(request)
    accept = request.headers.get("accept", "")
    if request.url.path in {"/", "/index.html"} or "text/html" in accept:
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
        response.headers["Pragma"] = "no-cache"
        response.headers["Expires"] = "0"
    return response


@app.get("/favicon.ico", include_in_schema=False)
def favicon():
    """返回发行包图标；没有图标时返回空响应，避免浏览器控制台出现 500 干扰排障。"""
    for icon_path in FAVICON_PATHS:
        if icon_path.exists() and icon_path.is_file():
            return FileResponse(icon_path, media_type="image/x-icon")
    return Response(status_code=204)


if FRONTEND_DIST.exists():
    app.mount("/", StaticFiles(directory=FRONTEND_DIST, html=True), name="frontend")
