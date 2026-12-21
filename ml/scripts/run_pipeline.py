"""Single-command training, ONNX export, regression gate, and local promotion."""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

from scripts.gate_model import main as gate_main
from scripts.train_grid import main as train_main

ML_ROOT = Path(__file__).resolve().parent.parent


def default_maps_dir() -> Path:
    data_dir = os.environ.get("MAVTT_DATA_DIR")
    return (Path(data_dir) if data_dir else ML_ROOT / "data") / "maps"


def default_out_root() -> Path:
    out_dir = os.environ.get("MAVTT_OUT_DIR")
    return Path(out_dir) if out_dir else ML_ROOT / "out"


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="run-pipeline",
        description="Run train-grid -> gate-model -> local promotion in one command.",
    )
    parser.add_argument("--maps-dir", type=Path, default=None)
    parser.add_argument("--manifest", type=Path, default=None)
    parser.add_argument("--out-dir", type=Path, default=None)
    parser.add_argument("--promote-dir", type=Path, default=None)
    parser.add_argument("--backbone", type=str, default="mobilenetv3_small_100")
    parser.add_argument("--no-pretrained", action="store_true")
    parser.add_argument("--epochs", type=int, default=15)
    parser.add_argument("--steps-per-epoch", type=int, default=32)
    parser.add_argument("--batch-size", type=int, default=4)
    parser.add_argument("--crop-size", type=int, default=512)
    parser.add_argument("--quantize-int8", action="store_true")
    parser.add_argument("--max-harmonic-rate", type=float, default=0.25)
    parser.add_argument("--max-neg-fp-rate", type=float, default=0.15)
    parser.add_argument("--seed", type=int, default=0)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    out_root = args.out_dir if args.out_dir is not None else default_out_root()
    train_dir = out_root / "train"
    promote_dir = (
        args.promote_dir if args.promote_dir is not None else out_root / "promoted"
    )

    train_argv = [
        "--out-dir",
        str(train_dir),
        "--backbone",
        args.backbone,
        "--epochs",
        str(args.epochs),
        "--steps-per-epoch",
        str(args.steps_per_epoch),
        "--batch-size",
        str(args.batch_size),
        "--crop-size",
        str(args.crop_size),
        "--seed",
        str(args.seed),
    ]
    if args.manifest is not None:
        train_argv.extend(["--manifest", str(args.manifest)])
    else:
        maps_dir = args.maps_dir if args.maps_dir is not None else default_maps_dir()
        train_argv.extend(["--maps-dir", str(maps_dir)])
    if args.no_pretrained:
        train_argv.append("--no-pretrained")
    if args.quantize_int8:
        train_argv.append("--quantize-int8")

    print("=== Step 1/2: train-grid ===")
    code = train_main(train_argv)
    if code != 0:
        return code

    candidate_name = (
        "grid_estimator.int8.onnx" if args.quantize_int8 else "grid_estimator.onnx"
    )
    candidate_path = train_dir / candidate_name

    gate_argv = [
        str(candidate_path),
        "--promote-dir",
        str(promote_dir),
        "--eval-size",
        str(args.crop_size),
        "--max-harmonic-rate",
        str(args.max_harmonic_rate),
        "--max-neg-fp-rate",
        str(args.max_neg_fp_rate),
        "--seed",
        str(args.seed),
    ]
    if args.manifest is not None:
        gate_argv.extend(["--manifest", str(args.manifest)])
    else:
        maps_dir = args.maps_dir if args.maps_dir is not None else default_maps_dir()
        gate_argv.extend(["--maps-dir", str(maps_dir)])

    contract_dir = promote_dir / "hvj"
    if contract_dir.is_dir():
        dated = sorted(
            p / candidate_name
            for p in contract_dir.iterdir()
            if p.is_dir() and (p / candidate_name).is_file()
        )
        if dated:
            gate_argv.extend(["--baseline", str(dated[-1])])

    print("=== Step 2/2: gate-model ===")
    return gate_main(gate_argv)


if __name__ == "__main__":
    sys.exit(main())
