"""功能说明：校验可视化修补请求，转换为原生离线工具参数；不调用导航地图生成。"""
import math


def repair_arguments(spec):
    """校验选区、有限坐标和资源预算；完整几何与拟合质量由 C++ 再次校验。"""
    def number(value, label, low=-1e6, high=1e6):
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or not low <= value <= high:
            raise RuntimeError(f"{label}超出允许范围")
        return float(value)

    def vector(value, size, label):
        if not isinstance(value, list) or len(value) != size:
            raise RuntimeError(f"{label}需要 {size} 个数值")
        return [number(v, label) for v in value]

    def polygon(value, size=2, label="边界"):
        if not isinstance(value, list) or not 3 <= len(value) <= 64:
            raise RuntimeError(f"{label}需要 3～64 个顶点")
        return [vector(v, size, label) for v in value]

    def encode(rows):
        return ";".join(",".join(map(str, row)) for row in rows)

    mode = spec.get("method")
    if mode not in {"fit", "quad"}:
        raise RuntimeError("未知地表修补方式")
    boundary = polygon(spec.get("boundary"))
    spacing = number(spec.get("spacing"), "补点间距", .01, .5)
    tolerance = number(spec.get("tolerance"), "拟合容差", .001, .1)
    exclusions = spec.get("exclusions", [])
    if not isinstance(exclusions, list) or len(exclusions) > 16:
        raise RuntimeError("排除区最多 16 个")
    args = ["--repair-kind", mode, "--repair-boundary", encode(boundary),
            "--repair-spacing", str(spacing), "--repair-tolerance", str(tolerance)]
    if exclusions:
        args += ["--repair-exclusions", "|".join(encode(polygon(p)) for p in exclusions)]
    if mode == "quad":
        corners = polygon(spec.get("corners"), 3, "四角坐标")
        if len(corners) != 4 or len(boundary) != 4:
            raise RuntimeError("四角补全需要四个周向顶点")
        args += ["--repair-corners", encode(corners)]
    else:
        reference = spec.get("reference")
        if not isinstance(reference, dict):
            raise RuntimeError("请选取参考地表点")
        if "samples" in reference:
            raw_samples = reference["samples"]
            if not isinstance(raw_samples, list) or not 1 <= len(raw_samples) <= 16:
                raise RuntimeError("参考地表点需要 1～16 个")
            samples = [vector(point, 3, "参考地表点") for point in raw_samples]
            radius = number(spec.get("referenceRadius", .3), "参考点邻域半径", .05, 2)
            args += ["--repair-samples", encode(samples), "--repair-radius", str(radius)]
        else:
            # 旧请求继续可读，已保存方案可迁移；新界面不再要求手填高度。
            heights = vector(spec.get("zRange"), 2, "参考点高度范围")
            if heights[0] > heights[1]:
                raise RuntimeError("参考点高度下限不能大于上限")
            vertices = polygon(reference.get("polygon"), label="参考点选区")
            if any(abs(v) > 1 for row in vertices for v in row):
                raise RuntimeError("参考点选区超出屏幕")
            matrix = vector(reference.get("matrix"), 16, "参考视图矩阵")
            args += ["--repair-z", ",".join(map(str, heights)), "--polygon", encode(vertices),
                     "--matrix", ",".join(map(str, matrix))]
    return args
