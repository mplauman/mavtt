"""Run the held-out regression gate on a candidate ONNX model."""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

from mavtt_ml.dataset import load_counted_dataset, split_by_group
from mavtt_ml.gate import (
    GateThresholds,
    check_regression_gate,
    evaluate_onnx,
    promote_local_bundle,
)
from mavtt_ml.manifest import load_manifest

ML_ROOT = Path(__file__).resolve().parent.parent


def default_maps_dir() -> Path:
    data_dir = os.environ.get("MAVTT_DATA_DIR")
    return (Path(data_dir) if data_dir else ML_ROOT / "data") / "maps"


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="gate-model",
        description="Evaluate candidate ONNX model against held-out val maps.",
    )
    parser.add_argument("candidate", type=Path, help="Path to candidate .onnx model")
    parser.add_argument("--baseline", type=Path, default=None, help="Baseline .onnx")
    parser.add_argument("--maps-dir", type=Path, default=None)
    parser.add_argument("--manifest", type=Path, default=None)
    parser.add_argument("--promote-dir", type=Path, default=None)
    parser.add_argument("--eval-size", type=int, default=512)
    parser.add_argument("--min-pitch", type=int, default=8)
    parser.add_argument("--max-pitch", type=int, default=256)
    parser.add_argument("--confidence-threshold", type=float, default=0.25)
    parser.add_argument("--max-harmonic-rate", type=float, default=0.25)
    parser.add_argument("--max-neg-fp-rate", type=float, default=0.15)
    parser.add_argument("--seed", type=int, default=0)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    if not args.candidate.is_file():
        print(f"error: candidate not found: {args.candidate}", file=sys.stderr)
        return 1

    if args.manifest is not None:
        gridded, negatives, splits = load_manifest(args.manifest)
        val_gridded = [s for s in gridded if splits.get(s.group_id) == "val"]
        val_neg = [n for n in negatives if splits.get(n.group_id) == "val"]
    else:
        maps_dir = args.maps_dir if args.maps_dir is not None else default_maps_dir()
        try:
            samples = load_counted_dataset(maps_dir)
        except RuntimeError as exc:
            print(f"error: {exc}", file=sys.stderr)
            return 1
        _, val_gridded = split_by_group(samples, val_fraction=0.2, seed=args.seed)
        val_neg = []

    if not val_gridded:
        print("error: no validation maps found", file=sys.stderr)
        return 1

    cand_metrics = evaluate_onnx(
        args.candidate,
        val_gridded,
        val_neg,
        eval_size=args.eval_size,
        min_pitch=args.min_pitch,
        max_pitch=args.max_pitch,
        confidence_threshold=args.confidence_threshold,
    )
    print(
        f"candidate: d_err=({cand_metrics.mean_dx_err:.2f}, "
        f"{cand_metrics.mean_dy_err:.2f}) "
        f"o_err=({cand_metrics.mean_ox_err:.2f}, {cand_metrics.mean_oy_err:.2f}) "
        f"harm={cand_metrics.harmonic_err_rate:.2%} "
        f"neg_fp={cand_metrics.neg_fp_rate:.2%} "
        f"conf={cand_metrics.mean_conf:.3f}"
    )

    base_metrics = None
    if args.baseline is not None:
        if not args.baseline.is_file():
            print(f"error: baseline not found: {args.baseline}", file=sys.stderr)
            return 1
        base_metrics = evaluate_onnx(
            args.baseline,
            val_gridded,
            val_neg,
            eval_size=args.eval_size,
            min_pitch=args.min_pitch,
            max_pitch=args.max_pitch,
            confidence_threshold=args.confidence_threshold,
        )
        print(
            f"baseline:  d_err=({base_metrics.mean_dx_err:.2f}, "
            f"{base_metrics.mean_dy_err:.2f}) "
            f"o_err=({base_metrics.mean_ox_err:.2f}, {base_metrics.mean_oy_err:.2f}) "
            f"harm={base_metrics.harmonic_err_rate:.2%} "
            f"neg_fp={base_metrics.neg_fp_rate:.2%} "
            f"conf={base_metrics.mean_conf:.3f}"
        )

    thresholds = GateThresholds(
        max_harmonic_err_rate=args.max_harmonic_rate,
        max_neg_fp_rate=args.max_neg_fp_rate,
    )
    failures = check_regression_gate(
        cand_metrics, baseline=base_metrics, thresholds=thresholds
    )
    if failures:
        for reason in failures:
            print(f"GATE FAILED: {reason}", file=sys.stderr)
        return 1

    print("GATE PASSED")
    if args.promote_dir is not None:
        dest = promote_local_bundle(
            args.candidate,
            cand_metrics,
            args.promote_dir,
            infer_size=args.eval_size,
            min_pitch=args.min_pitch,
            max_pitch=args.max_pitch,
            confidence_threshold=args.confidence_threshold,
        )
        print(f"promoted local bundle to {dest.parent}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
