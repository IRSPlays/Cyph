"""Clean SVG graph plotter for mathematical functions and physics/chemistry curves."""
from __future__ import annotations

import ast
import math
from xml.sax.saxutils import escape

_SAFE_FUNCS = {
    "sin": math.sin,
    "cos": math.cos,
    "tan": math.tan,
    "sqrt": math.sqrt,
    "abs": abs,
    "exp": math.exp,
    "log": math.log,
    "ln": math.log,
    "pi": math.pi,
    "e": math.e,
}


def _eval_expr(expr: str, x: float) -> float:
    clean = expr.strip().replace("^", "**")
    if clean.startswith("y="):
        clean = clean[2:].strip()
    elif "=" in clean:
        clean = clean.split("=", 1)[1].strip()
    node = ast.parse(clean, mode="eval")
    for sub in ast.walk(node):
        if isinstance(sub, (ast.Expression, ast.BinOp, ast.UnaryOp, ast.Call, ast.Name, ast.Load, ast.Constant,
                            ast.Add, ast.Sub, ast.Mult, ast.Div, ast.Pow, ast.USub, ast.UAdd)):
            if isinstance(sub, ast.Name) and sub.id != "x" and sub.id not in _SAFE_FUNCS:
                raise ValueError(f"unsupported symbol: {sub.id}")
            continue
        raise ValueError("unsupported expression")
    return float(eval(compile(node, "<graph>", "eval"), {"__builtins__": {}}, {**_SAFE_FUNCS, "x": x}))


def plot_svg(expr: str, x_min: float = -10.0, x_max: float = 10.0, title: str = "", width: int = 520, height: int = 340) -> str:
    """Plot y = f(x) over [x_min, x_max] as a crisp self-contained dark Study V3 SVG."""
    if x_max <= x_min:
        x_min, x_max = -10.0, 10.0
    steps = 160
    pts: list[tuple[float, float]] = []
    for i in range(steps + 1):
        xv = x_min + (x_max - x_min) * (i / steps)
        try:
            yv = _eval_expr(expr, xv)
            if math.isfinite(yv) and abs(yv) < 1e6:
                pts.append((xv, yv))
        except Exception:
            continue
    if not pts:
        raise ValueError("could not evaluate expression")
    ys = [p[1] for p in pts]
    y_min, y_max = min(ys), max(ys)
    if y_max - y_min < 1e-6:
        y_min -= 1.0
        y_max += 1.0
    pad = 32.0
    pw, ph = width - 2 * pad, height - 2 * pad

    def map_pt(xv: float, yv: float) -> tuple[float, float]:
        sx = pad + ((xv - x_min) / (x_max - x_min)) * pw
        sy = pad + (1.0 - (yv - y_min) / (y_max - y_min)) * ph
        return round(sx, 1), round(sy, 1)

    poly = " ".join(f"{sx},{sy}" for sx, sy in (map_pt(x, y) for x, y in pts))
    axes = []
    if x_min <= 0 <= x_max:
        ax_x, _ = map_pt(0.0, y_min)
        axes.append(f'<line x1="{ax_x}" y1="{pad}" x2="{ax_x}" y2="{height - pad}" stroke="#394430" stroke-width="1.5"/>')
    if y_min <= 0 <= y_max:
        _, ax_y = map_pt(x_min, 0.0)
        axes.append(f'<line x1="{pad}" y1="{ax_y}" x2="{width - pad}" y2="{ax_y}" stroke="#394430" stroke-width="1.5"/>')
    lbl = escape(title or expr)
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}">'
        f'<rect width="{width}" height="{height}" rx="12" fill="#10150e"/>'
        + "".join(axes)
        + f'<polyline fill="none" stroke="#5dff7a" stroke-width="2.5" stroke-linejoin="round" points="{poly}"/>'
        f'<text x="{pad}" y="20" fill="#dbe6cb" font-family="DM Mono, monospace" font-size="12">{lbl}</text>'
        f'</svg>'
    )
