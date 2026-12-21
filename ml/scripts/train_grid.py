"""Train GridHeatmapNet, evaluate with solve_hvj, and export ONNX locally."""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

import torch
from torch.utils.data import DataLoader

from mavtt_ml.dataset import load_counted_dataset, split_by_group
from mavtt_ml.export_onnx import export_to_onnx, verify_onnx_parity
from mavtt_ml.manifest import load_manifest
from mavtt_ml.model import GridHeatmapNet
from mavtt_ml.quantize import quantize_onnx_int8
from mavtt_ml.train import (
    RandomCropGridDataset,
    evaluate_model,
    heatmap_loss,
    prepare_maps,
)

ML_ROOT = Path(__file__).resolve().parent.parent


def default_maps_dir() -> Path:
    data_dir = os.environ.get("MAVTT_DATA_DIR")
    return (Path(data_dir) if data_dir else ML_ROOT / "data") / "maps"


def default_out_dir() -> Path:
    out_dir = os.environ.get("MAVTT_OUT_DIR")
    return (Path(out_dir) if out_dir else ML_ROOT / "out") / "train"


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="train-grid",
        description="Train timm student model for H/V/J heatmaps and export ONNX.",
    )
    parser.add_argument("--maps-dir", type=Path, default=None)
    parser.add_argument("--manifest", type=Path, default=None)
    parser.add_argument("--out-dir", type=Path, default=None)
    parser.add_argument("--backbone", type=str, default="mobilenetv3_small_100")
    parser.add_argument("--no-pretrained", action="store_true")
    parser.add_argument("--resume", type=Path, default=None)
    parser.add_argument("--teacher", type=Path, default=None)
    parser.add_argument("--distill-weight", type=float, default=0.5)
    parser.add_argument("--quantize-int8", action="store_true")
    parser.add_argument("--epochs", type=int, default=15)
    parser.add_argument("--steps-per-epoch", type=int, default=32)
    parser.add_argument("--batch-size", type=int, default=4)
    parser.add_argument("--crop-size", type=int, default=512)
    parser.add_argument("--lr", type=float, default=3e-4)
    parser.add_argument("--seed", type=int, default=0)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    maps_dir = args.maps_dir if args.maps_dir is not None else default_maps_dir()
    out_dir = args.out_dir if args.out_dir is not None else default_out_dir()

    if args.manifest is not None:
        samples, _, splits = load_manifest(args.manifest)
        train_samples = [s for s in samples if splits.get(s.group_id) != "val"]
        val_samples = [s for s in samples if splits.get(s.group_id) == "val"]
    else:
        try:
            samples = load_counted_dataset(maps_dir)
        except RuntimeError as exc:
            print(f"error: {exc}", file=sys.stderr)
            return 1
        train_samples, val_samples = split_by_group(
            samples, val_fraction=0.2, seed=args.seed
        )

    if not samples:
        print(f"no counted samples found in {maps_dir}", file=sys.stderr)
        return 1

    if not train_samples:
        train_samples = val_samples
    if not val_samples:
        val_samples = train_samples

    print(
        f"loaded {len(samples)} maps "
        f"(train={len(train_samples)}, val={len(val_samples)})"
    )
    train_maps = prepare_maps(train_samples)
    val_maps = prepare_maps(val_samples)

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    torch.manual_seed(args.seed)
    model = GridHeatmapNet(args.backbone, pretrained=not args.no_pretrained).to(device)
    if args.resume is not None:
        model.load_state_dict(
            torch.load(args.resume, map_location=device, weights_only=True)
        )

    teacher: GridHeatmapNet | None = None
    if args.teacher is not None:
        teacher = GridHeatmapNet(args.backbone, pretrained=False).to(device)
        teacher.load_state_dict(
            torch.load(args.teacher, map_location=device, weights_only=True)
        )
        teacher.eval()

    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-4)

    out_dir.mkdir(parents=True, exist_ok=True)
    ckpt_path = out_dir / "best.pt"
    best_err = float("inf")

    for epoch in range(1, args.epochs + 1):
        model.train()
        ds = RandomCropGridDataset(
            train_maps,
            crop_size=args.crop_size,
            samples_per_epoch=args.steps_per_epoch * args.batch_size,
            seed=args.seed + epoch * 1000,
        )
        loader = DataLoader(ds, batch_size=args.batch_size, shuffle=True)
        total_loss = 0.0
        for rgb, target in loader:
            rgb, target = rgb.to(device), target.to(device)
            teacher_probs = teacher.predict_probs(rgb) if teacher is not None else None
            optimizer.zero_grad()
            loss = heatmap_loss(
                model(rgb),
                target,
                teacher_probs=teacher_probs,
                distill_weight=args.distill_weight,
            )
            loss.backward()
            optimizer.step()
            total_loss += float(loss.item())

        avg_loss = total_loss / max(1, len(loader))
        metrics = evaluate_model(
            model, val_maps, eval_size=args.crop_size, device=device
        )
        pitch_err = 0.5 * (metrics.mean_dx_err + metrics.mean_dy_err)
        print(
            f"epoch {epoch}/{args.epochs}  loss={avg_loss:.4f}  "
            f"d_err=({metrics.mean_dx_err:.2f}, {metrics.mean_dy_err:.2f})  "
            f"o_err=({metrics.mean_ox_err:.2f}, {metrics.mean_oy_err:.2f})  "
            f"harm_err={metrics.harmonic_err_rate:.2%}  conf={metrics.mean_conf:.3f}"
        )
        if pitch_err <= best_err:
            best_err = pitch_err
            torch.save(model.state_dict(), ckpt_path)

    model.load_state_dict(torch.load(ckpt_path, map_location="cpu", weights_only=True))
    evaluate_model(
        model.to(device),
        val_maps,
        eval_size=args.crop_size,
        device=device,
        debug_dir=out_dir / "eval_debug",
    )

    onnx_path = export_to_onnx(
        model, out_dir / "grid_estimator.onnx", input_size=args.crop_size
    )
    max_diff = verify_onnx_parity(model, onnx_path, input_size=min(256, args.crop_size))
    print(f"exported {onnx_path} (onnx parity max_abs_diff={max_diff:.2e})")
    if args.quantize_int8:
        int8_path = quantize_onnx_int8(onnx_path, out_dir / "grid_estimator.int8.onnx")
        print(f"quantized {int8_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
