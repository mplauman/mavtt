"""Visual diagnostic rendering for ground-truth grids and H/V/J heatmaps."""

from __future__ import annotations

import numpy as np
from PIL import Image, ImageDraw

from mavtt_ml.dataset import GridLabel


def draw_gt_overlay(image: np.ndarray, label: GridLabel) -> Image.Image:
    """Return an RGB image with ground-truth grid lines drawn in cyan."""
    canvas = Image.fromarray(image).convert("RGB")
    draw = ImageDraw.Draw(canvas)
    w, h = canvas.size

    x = label.ox
    while x < w:
        ix = round(x - 0.5)
        if 0 <= ix < w:
            draw.line([(ix, 0), (ix, h - 1)], fill=(0, 255, 255), width=1)
        x += label.dx

    y = label.oy
    while y < h:
        iy = round(y - 0.5)
        if 0 <= iy < h:
            draw.line([(0, iy), (w - 1, iy)], fill=(0, 255, 255), width=1)
        y += label.dy

    return canvas


def _heatmap_panel(channel: np.ndarray, color: tuple[int, int, int]) -> Image.Image:
    clean = np.nan_to_num(channel, nan=0.0, posinf=1.0, neginf=0.0)
    scaled = np.clip(clean, 0.0, 1.0)[..., None] * np.array(color, dtype=np.float32)
    return Image.fromarray(scaled.astype(np.uint8), mode="RGB")


def render_diagnostic_panel(
    image: np.ndarray, label: GridLabel, hvj: np.ndarray
) -> Image.Image:
    """Combine GT overlay and H/V/J heatmaps into a 2x2 diagnostic PNG."""
    h, w = image.shape[:2]
    gt_img = draw_gt_overlay(image, label)
    h_img = _heatmap_panel(hvj[0], (255, 90, 90))
    v_img = _heatmap_panel(hvj[1], (90, 255, 140))
    j_img = _heatmap_panel(hvj[2], (120, 190, 255))

    panels = [
        ("GT overlay", gt_img),
        ("H (horiz)", h_img),
        ("V (vert)", v_img),
        ("J (junc)", j_img),
    ]
    grid = Image.new("RGB", (w * 2, h * 2))
    draw = ImageDraw.Draw(grid)
    for idx, (title, panel) in enumerate(panels):
        ox = (idx % 2) * w
        oy = (idx // 2) * h
        grid.paste(panel, (ox, oy))
        draw.rectangle([ox + 4, oy + 4, ox + 96, oy + 20], fill=(0, 0, 0))
        draw.text((ox + 8, oy + 6), title, fill=(255, 255, 255))
    return grid
