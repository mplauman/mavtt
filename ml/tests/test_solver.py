from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image

from mavtt_ml.dataset import GridLabel, render_hvj_heatmaps
from mavtt_ml.solver import solve_hvj
from scripts.solve_debug import main as solve_debug_main


def _phase_err(pred: float, target: float, pitch: float) -> float:
    diff = abs((pred - target) % pitch)
    return min(diff, pitch - diff)


def test_solver_recovers_clean_grid_subpixel() -> None:
    gt = GridLabel(dx=42.3, dy=37.6, ox=11.4, oy=23.8)
    hvj = render_hvj_heatmaps(512, 512, gt, sigma=1.5)

    res = solve_hvj(hvj)

    assert res.is_valid
    assert res.confidence > 0.5
    assert abs(res.dx - gt.dx) < 0.2
    assert abs(res.dy - gt.dy) < 0.2
    assert _phase_err(res.ox, gt.ox, gt.dx) < 0.25
    assert _phase_err(res.oy, gt.oy, gt.dy) < 0.25


def test_solver_handles_noise_and_occlusion() -> None:
    rng = np.random.default_rng(7)
    gt = GridLabel(dx=48.0, dy=48.0, ox=19.2, oy=7.5)
    hvj = render_hvj_heatmaps(512, 512, gt, sigma=1.5)

    mask = rng.random((512, 512)) >= 0.5
    corrupted = hvj * mask[None, :, :]
    corrupted += rng.normal(0.0, 0.15, size=corrupted.shape).astype(np.float32)
    corrupted = np.clip(corrupted, 0.0, 1.0)

    res = solve_hvj(corrupted)

    assert res.is_valid
    assert abs(res.dx - gt.dx) < 0.4
    assert abs(res.dy - gt.dy) < 0.4
    assert _phase_err(res.ox, gt.ox, gt.dx) < 0.5
    assert _phase_err(res.oy, gt.oy, gt.dy) < 0.5


def test_solver_avoids_2x_and_half_x_harmonics() -> None:
    # 2x trap: small pitch (18 px) should not lock onto 36 px.
    gt_small = GridLabel(dx=18.0, dy=18.0, ox=5.0, oy=9.0)
    res_small = solve_hvj(render_hvj_heatmaps(512, 512, gt_small, sigma=1.2))
    assert abs(res_small.dx - 18.0) < 0.3
    assert abs(res_small.dy - 18.0) < 0.3

    # 0.5x cross-hatch distractor: half-period lines in H/V without J support.
    gt = GridLabel(dx=44.0, dy=44.0, ox=10.0, oy=14.0)
    hvj = render_hvj_heatmaps(512, 512, gt, sigma=1.5)
    half = GridLabel(dx=44.0, dy=44.0, ox=32.0, oy=36.0)
    distractor = render_hvj_heatmaps(512, 512, half, sigma=1.5)
    hvj[0] = np.maximum(hvj[0], 0.45 * distractor[0])
    hvj[1] = np.maximum(hvj[1], 0.45 * distractor[1])

    res_hatch = solve_hvj(hvj)
    assert res_hatch.is_valid
    assert abs(res_hatch.dx - 44.0) < 0.3
    assert abs(res_hatch.dy - 44.0) < 0.3


def test_solver_rejects_gridless_negatives() -> None:
    blank = np.zeros((3, 256, 256), dtype=np.float32)
    res_blank = solve_hvj(blank)
    assert not res_blank.is_valid
    assert res_blank.confidence < 0.1

    rng = np.random.default_rng(123)
    noise = rng.uniform(0.0, 0.4, size=(3, 256, 256)).astype(np.float32)
    res_noise = solve_hvj(noise)
    assert not res_noise.is_valid
    assert res_noise.confidence < 0.25


def test_solve_debug_cli_writes_plot(tmp_path: Path) -> None:
    maps_dir = tmp_path / "maps"
    maps_dir.mkdir()
    out_dir = tmp_path / "out"
    Image.new("RGB", (512, 512)).save(maps_dir / "crypt.png")
    (maps_dir / "crypt.yml").write_text(
        "source: counted\ncols: 16\nrows: 16\n", encoding="utf-8"
    )

    code = solve_debug_main(
        ["crypt", "--maps-dir", str(maps_dir), "--out-dir", str(out_dir)]
    )
    assert code == 0
    assert (out_dir / "crypt_solver.png").is_file()
