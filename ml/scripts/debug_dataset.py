"""Generate visual diagnostic PNGs from the read-only map dataset."""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

import numpy as np
from PIL import Image

from mavtt_ml.dataset import (
    crop_sample,
    dihedral_transform,
    load_counted_dataset,
    render_hvj_heatmaps,
    rescale_sample,
    sample_seed,
)
from mavtt_ml.debug_viz import render_diagnostic_panel

ML_ROOT = Path(__file__).resolve().parent.parent


def default_maps_dir() -> Path:
    data_dir = os.environ.get("MAVTT_DATA_DIR")
    return (Path(data_dir) if data_dir else ML_ROOT / "data") / "maps"


def default_out_dir() -> Path:
    out_dir = os.environ.get("MAVTT_OUT_DIR")
    return (Path(out_dir) if out_dir else ML_ROOT / "out") / "debug"


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="debug-dataset",
        description="Render GT grid overlays and H/V/J heatmaps for inspection.",
    )
    parser.add_argument(
        "maps",
        nargs="*",
        help="Optional map names/stems/paths to process (default: all)",
    )
    parser.add_argument("--maps-dir", type=Path, default=None)
    parser.add_argument("--out-dir", type=Path, default=None)
    parser.add_argument("--crop-size", type=int, default=512)
    parser.add_argument("--samples-per-map", type=int, default=2)
    parser.add_argument("--sigma", type=float, default=1.5)
    parser.add_argument("--seed", type=int, default=0)
    return parser


def _matches_filter(sample_path: Path, targets: list[str]) -> bool:
    for target in targets:
        t = Path(target)
        if sample_path == t or sample_path.name == target or sample_path.stem == target:
            return True
    return False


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
        samples = [s for s in samples if _matches_filter(s.path, args.maps)]
        if not samples:
            print(
                f"error: no matching maps for {args.maps} in {maps_dir}",
                file=sys.stderr,
            )
            return 1

    if not samples:
        print(f"no counted samples found in {maps_dir}", file=sys.stderr)
        return 1

    out_dir.mkdir(parents=True, exist_ok=True)
    for sample in samples:
        try:
            with Image.open(sample.path) as im:
                rgb = np.asarray(im.convert("RGB"))
        except Exception as exc:
            print(
                f"error: failed to decode {sample.path}: {type(exc).__name__}: {exc}",
                file=sys.stderr,
            )
            return 1

        rng = np.random.default_rng(sample_seed(sample.path, args.seed))
        for idx in range(args.samples_per_map):
            h, w = rgb.shape[:2]
            cw = min(w, args.crop_size)
            ch = min(h, args.crop_size)
            x0 = int(rng.integers(0, w - cw + 1))
            y0 = int(rng.integers(0, h - ch + 1))

            img, lbl = crop_sample(
                rgb, sample.label, x0=x0, y0=y0, crop_w=cw, crop_h=ch
            )
            scale = float(rng.uniform(0.85, 1.15))
            img, lbl = rescale_sample(
                img,
                lbl,
                new_w=max(32, round(cw * scale)),
                new_h=max(32, round(ch * scale)),
            )
            img, lbl = dihedral_transform(
                img,
                lbl,
                k_rot90=int(rng.integers(0, 4)),
                flip_h=bool(rng.integers(0, 2)),
            )

            hvj = render_hvj_heatmaps(img.shape[1], img.shape[0], lbl, sigma=args.sigma)
            panel = render_diagnostic_panel(img, lbl, hvj)
            dest = out_dir / f"{sample.path.stem}_{idx}.png"
            panel.save(dest)
            print(f"wrote {dest}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
