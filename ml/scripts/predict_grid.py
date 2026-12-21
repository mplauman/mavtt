"""Run a trained ONNX grid estimator + deterministic solver on any map image."""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image

from mavtt_ml.dataset import GridLabel
from mavtt_ml.debug_viz import render_diagnostic_panel
from mavtt_ml.solver import solve_hvj
from mavtt_ml.solver_viz import render_solver_diagnostics

ML_ROOT = Path(__file__).resolve().parent.parent


def default_model_path() -> Path:
    out_dir = os.environ.get("MAVTT_OUT_DIR")
    return (
        (Path(out_dir) if out_dir else ML_ROOT / "out")
        / "train"
        / "grid_estimator.onnx"
    )


def default_out_dir() -> Path:
    out_dir = os.environ.get("MAVTT_OUT_DIR")
    return (Path(out_dir) if out_dir else ML_ROOT / "out") / "predict"


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="predict-grid",
        description="Predict grid alignment on map image(s) with an ONNX model.",
    )
    parser.add_argument("images", nargs="+", type=Path, help="Map image(s) to inspect")
    parser.add_argument("--model", type=Path, default=None, help="Path to .onnx model")
    parser.add_argument("--out-dir", type=Path, default=None, help="Output directory")
    parser.add_argument("--size", type=int, default=512, help="Inference tensor size")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    model_path = args.model if args.model is not None else default_model_path()
    out_dir = args.out_dir if args.out_dir is not None else default_out_dir()

    if not model_path.is_file():
        print(
            f"error: model not found at {model_path} (run 'train-grid' first)",
            file=sys.stderr,
        )
        return 1

    session = ort.InferenceSession(str(model_path), providers=["CPUExecutionProvider"])
    out_dir.mkdir(parents=True, exist_ok=True)

    for image_path in args.images:
        try:
            with Image.open(image_path) as im:
                orig_w, orig_h = im.size
                resized = im.convert("RGB").resize(
                    (args.size, args.size), Image.Resampling.BILINEAR
                )
        except Exception as exc:
            print(
                f"error: failed to load {image_path}: {type(exc).__name__}: {exc}",
                file=sys.stderr,
            )
            return 1

        rgb = np.asarray(resized, dtype=np.uint8)
        x = (rgb.transpose(2, 0, 1).astype(np.float32) / 255.0)[None, ...]
        hvj = session.run(["hvj"], {"rgb": x})[0][0]

        res = solve_hvj(hvj)
        sx = orig_w / args.size
        sy = orig_h / args.size
        dx_orig = res.dx * sx
        dy_orig = res.dy * sy
        ox_orig = res.ox * sx
        oy_orig = res.oy * sy
        est_cols = orig_w / max(dx_orig, 1e-6)
        est_rows = orig_h / max(dy_orig, 1e-6)

        print(
            f"{image_path.name} ({orig_w}x{orig_h}): "
            f"dx={dx_orig:.2f} dy={dy_orig:.2f} ox={ox_orig:.2f} oy={oy_orig:.2f} "
            f"(~{est_cols:.1f}x{est_rows:.1f} cells) "
            f"conf={res.confidence:.3f} valid={res.is_valid}"
        )

        pred_lbl = GridLabel(dx=res.dx, dy=res.dy, ox=res.ox, oy=res.oy)
        render_diagnostic_panel(rgb, pred_lbl, hvj).save(
            out_dir / f"{image_path.stem}_pred.png"
        )
        render_solver_diagnostics(res).save(out_dir / f"{image_path.stem}_solver.png")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
