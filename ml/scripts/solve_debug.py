"""Run the deterministic grid solver on synthetic/target H/V/J heatmaps."""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

import numpy as np

from mavtt_ml.dataset import (
    GridLabel,
    load_counted_dataset,
    render_hvj_heatmaps,
    sample_seed,
)
from mavtt_ml.solver import solve_hvj
from mavtt_ml.solver_viz import render_solver_diagnostics

ML_ROOT = Path(__file__).resolve().parent.parent


def default_maps_dir() -> Path:
    data_dir = os.environ.get("MAVTT_DATA_DIR")
    return (Path(data_dir) if data_dir else ML_ROOT / "data") / "maps"


def default_out_dir() -> Path:
    out_dir = os.environ.get("MAVTT_OUT_DIR")
    return (Path(out_dir) if out_dir else ML_ROOT / "out") / "solver"


def _wrapped_phase_error(pred: float, target: float, pitch: float) -> float:
    diff = abs((pred - target) % pitch)
    return min(diff, pitch - diff)


def _corrupt_hvj(
    hvj: np.ndarray,
    *,
    rng: np.random.Generator,
    noise_std: float,
    occlusion: float,
) -> np.ndarray:
    out = hvj.copy()
    if occlusion > 0.0:
        mask = rng.random(out.shape[1:]) >= occlusion
        out *= mask[None, :, :]
    if noise_std > 0.0:
        out += rng.normal(0.0, noise_std, size=out.shape).astype(np.float32)
    return np.clip(out, 0.0, 1.0)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="solve-debug",
        description="Run deterministic solver on H/V/J heatmaps and write 1D plots.",
    )
    parser.add_argument("maps", nargs="*", help="Optional map names/stems/paths")
    parser.add_argument("--maps-dir", type=Path, default=None)
    parser.add_argument("--out-dir", type=Path, default=None)
    parser.add_argument("--crop-size", type=int, default=512)
    parser.add_argument("--noise", type=float, default=0.10)
    parser.add_argument("--occlusion", type=float, default=0.25)
    parser.add_argument("--seed", type=int, default=0)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    maps_dir = args.maps_dir if args.maps_dir is not None else default_maps_dir()
    out_dir = args.out_dir if args.out_dir is not None else default_out_dir()

    try:
        samples = load_counted_dataset(maps_dir)
    except RuntimeError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1

    if args.maps:
        targets = set(args.maps)
        samples = [
            s
            for s in samples
            if s.path.stem in targets
            or s.path.name in targets
            or str(s.path) in targets
        ]
    if not samples:
        print(f"no counted samples found in {maps_dir}", file=sys.stderr)
        return 1

    out_dir.mkdir(parents=True, exist_ok=True)
    for sample in samples:
        rng = np.random.default_rng(sample_seed(sample.path, args.seed))
        # Take a 3/4 interior chunk and rescale to crop_size so multiple grid
        # cells are visible even on high-resolution (e.g. 14k) maps.
        cw = max(1, round(sample.width * 0.75))
        ch = max(1, round(sample.height * 0.75))
        x0 = int(rng.integers(0, sample.width - cw + 1))
        y0 = int(rng.integers(0, sample.height - ch + 1))

        sx = args.crop_size / cw
        sy = args.crop_size / ch
        ox_crop = (sample.label.ox - x0) % sample.label.dx
        oy_crop = (sample.label.oy - y0) % sample.label.dy
        gt = GridLabel(
            dx=sample.label.dx * sx,
            dy=sample.label.dy * sy,
            ox=ox_crop * sx,
            oy=oy_crop * sy,
        )
        hvj = render_hvj_heatmaps(args.crop_size, args.crop_size, gt, sigma=1.5)
        noisy = _corrupt_hvj(
            hvj, rng=rng, noise_std=args.noise, occlusion=args.occlusion
        )
        res = solve_hvj(noisy)

        dx_err = abs(res.dx - gt.dx)
        dy_err = abs(res.dy - gt.dy)
        ox_err = _wrapped_phase_error(res.ox, gt.ox, gt.dx)
        oy_err = _wrapped_phase_error(res.oy, gt.oy, gt.dy)
        print(
            f"{sample.path.stem}: "
            f"d_err=({dx_err:.2f}, {dy_err:.2f}) "
            f"o_err=({ox_err:.2f}, {oy_err:.2f}) "
            f"conf={res.confidence:.3f} valid={res.is_valid}"
        )

        plot = render_solver_diagnostics(res, gt=gt)
        plot.save(out_dir / f"{sample.path.stem}_solver.png")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
