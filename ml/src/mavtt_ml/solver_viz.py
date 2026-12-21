"""1D diagnostic plot rendering for the deterministic H/V/J grid solver."""

from __future__ import annotations

import numpy as np
from PIL import Image, ImageDraw

from mavtt_ml.dataset import GridLabel
from mavtt_ml.solver import AxisDiagnostics, SolverResult


def _draw_curve_panel(
    width: int,
    height: int,
    values: np.ndarray,
    *,
    title: str,
    color: tuple[int, int, int],
    vlines: list[tuple[float, tuple[int, int, int]]] | None = None,
    y_min: float | None = None,
    y_max: float | None = None,
) -> Image.Image:
    panel = Image.new("RGB", (width, height), (22, 24, 29))
    draw = ImageDraw.Draw(panel)
    pad_x, pad_top, pad_bot = 12, 24, 10
    plot_w = max(1, width - 2 * pad_x)
    plot_h = max(1, height - pad_top - pad_bot)

    lo = float(values.min()) if y_min is None else y_min
    hi = float(values.max()) if y_max is None else y_max
    if hi - lo < 1e-9:
        hi = lo + 1.0

    # Zero baseline if inside range.
    if lo < 0.0 < hi:
        zy = pad_top + plot_h * (1.0 - (0.0 - lo) / (hi - lo))
        draw.line([(pad_x, zy), (pad_x + plot_w, zy)], fill=(65, 70, 80), width=1)

    n = len(values)
    if vlines and n > 1:
        for pos, lcolor in vlines:
            if 0.0 <= pos <= n - 1:
                px = pad_x + (pos / (n - 1)) * plot_w
                draw.line([(px, pad_top), (px, pad_top + plot_h)], fill=lcolor, width=1)

    if n > 1:
        pts: list[tuple[float, float]] = []
        for i, v in enumerate(values):
            px = pad_x + (i / (n - 1)) * plot_w
            norm = np.clip((float(v) - lo) / (hi - lo), 0.0, 1.0)
            py = pad_top + plot_h * (1.0 - norm)
            pts.append((px, py))
        draw.line(pts, fill=color, width=2)

    draw.text((10, 6), title, fill=(230, 235, 245))
    return panel


def _axis_panels(
    diag: AxisDiagnostics,
    *,
    axis_name: str,
    gt_pitch: float | None,
    panel_w: int,
    panel_h: int,
) -> tuple[Image.Image, Image.Image]:
    ticks: list[tuple[float, tuple[int, int, int]]] = []
    pos = diag.phase
    while pos < len(diag.profile):
        ticks.append((pos - 0.5, (0, 220, 220)))
        pos += diag.pitch

    prof_title = (
        f"{axis_name} projection  pred=({diag.pitch:.2f}, {diag.phase:.2f}) "
        f"conf={diag.confidence:.2f}"
    )
    if gt_pitch is not None:
        prof_title += f"  gt_d={gt_pitch:.2f}"
    prof_img = _draw_curve_panel(
        panel_w,
        panel_h,
        diag.profile,
        title=prof_title,
        color=(110, 210, 255),
        vlines=ticks,
        y_min=0.0,
    )

    ac_markers = [
        (0.5 * diag.pitch, (190, 120, 90)),
        (diag.pitch, (90, 255, 140)),
        (2.0 * diag.pitch, (255, 190, 90)),
    ]
    ac_title = (
        f"{axis_name} autocorr  0.5x={0.5 * diag.pitch:.1f}  "
        f"1x={diag.pitch:.1f}  2x={2 * diag.pitch:.1f}"
    )
    ac_img = _draw_curve_panel(
        panel_w,
        panel_h,
        diag.autocorr,
        title=ac_title,
        color=(235, 235, 245),
        vlines=ac_markers,
        y_min=-0.5,
        y_max=1.0,
    )
    return prof_img, ac_img


def render_solver_diagnostics(
    result: SolverResult,
    *,
    gt: GridLabel | None = None,
    panel_w: int = 640,
    panel_h: int = 180,
) -> Image.Image:
    """Render a 2x2 1D diagnostic PNG (X/Y projections and autocorrelations)."""
    xp, xa = _axis_panels(
        result.x_diag,
        axis_name="X",
        gt_pitch=gt.dx if gt else None,
        panel_w=panel_w,
        panel_h=panel_h,
    )
    yp, ya = _axis_panels(
        result.y_diag,
        axis_name="Y",
        gt_pitch=gt.dy if gt else None,
        panel_w=panel_w,
        panel_h=panel_h,
    )

    header_h = 28
    canvas = Image.new("RGB", (panel_w * 2, panel_h * 2 + header_h), (14, 16, 20))
    draw = ImageDraw.Draw(canvas)
    status = "VALID" if result.is_valid else "REJECTED"
    summary = (
        f"Solver [{status}]  dx={result.dx:.2f}  dy={result.dy:.2f}  "
        f"ox={result.ox:.2f}  oy={result.oy:.2f}  conf={result.confidence:.3f}"
    )
    if gt is not None:
        summary += (
            f"   |   GT: dx={gt.dx:.2f} dy={gt.dy:.2f} ox={gt.ox:.2f} oy={gt.oy:.2f}"
        )
    draw.text((12, 8), summary, fill=(245, 245, 250))

    canvas.paste(xp, (0, header_h))
    canvas.paste(xa, (panel_w, header_h))
    canvas.paste(yp, (0, header_h + panel_h))
    canvas.paste(ya, (panel_w, header_h + panel_h))
    return canvas
