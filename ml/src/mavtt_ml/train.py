"""Training, validation, and end-to-end solver evaluation for GridHeatmapNet."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image
from torch.utils.data import Dataset

from mavtt_ml.dataset import (
    GridLabel,
    MapSample,
    crop_sample,
    dihedral_transform,
    render_hvj_heatmaps,
    rescale_sample,
)
from mavtt_ml.debug_viz import render_diagnostic_panel
from mavtt_ml.model import GridHeatmapNet
from mavtt_ml.solver import solve_hvj


@dataclass(frozen=True)
class LoadedMap:
    """In-memory working-resolution map and its aligned grid label."""

    rgb: np.ndarray
    label: GridLabel
    sample: MapSample


def prepare_maps(samples: list[MapSample], *, max_side: int = 2048) -> list[LoadedMap]:
    """Load maps once, downsampling huge images to ``max_side`` to save RAM."""
    loaded: list[LoadedMap] = []
    for sample in samples:
        with Image.open(sample.path) as im:
            rgb = np.asarray(im.convert("RGB"))
        h, w = rgb.shape[:2]
        label = sample.label
        if max(w, h) > max_side:
            scale = max_side / max(w, h)
            rgb, label = rescale_sample(
                rgb,
                label,
                new_w=max(64, round(w * scale)),
                new_h=max(64, round(h * scale)),
            )
        loaded.append(LoadedMap(rgb=rgb, label=label, sample=sample))
    return loaded


class RandomCropGridDataset(Dataset):
    """Generates augmented ``(rgb, hvj)`` tensors from ``LoadedMap`` items."""

    def __init__(
        self,
        maps: list[LoadedMap],
        *,
        crop_size: int = 512,
        samples_per_epoch: int = 160,
        sigma: float = 1.5,
        seed: int = 0,
    ) -> None:
        self.maps = maps
        self.crop_size = crop_size
        self.samples_per_epoch = samples_per_epoch
        self.sigma = sigma
        self.seed = seed

    def __len__(self) -> int:
        return self.samples_per_epoch

    def __getitem__(self, index: int) -> tuple[torch.Tensor, torch.Tensor]:
        rng = np.random.default_rng(self.seed + index * 7919)
        item = self.maps[int(rng.integers(0, len(self.maps)))]
        h, w = item.rgb.shape[:2]

        # 15% full-map crops so borders are not confused with grid lines;
        # otherwise 2/3 to 3/4 interior chunks.
        if rng.random() < 0.15:
            cw, ch, x0, y0 = w, h, 0, 0
        else:
            frac = float(rng.uniform(0.60, 0.85))
            cw = max(32, round(w * frac))
            ch = max(32, round(h * frac))
            x0 = int(rng.integers(0, w - cw + 1))
            y0 = int(rng.integers(0, h - ch + 1))

        img, lbl = crop_sample(item.rgb, item.label, x0=x0, y0=y0, crop_w=cw, crop_h=ch)
        img, lbl = rescale_sample(img, lbl, new_w=self.crop_size, new_h=self.crop_size)
        img, lbl = dihedral_transform(
            img,
            lbl,
            k_rot90=int(rng.integers(0, 4)),
            flip_h=bool(rng.integers(0, 2)),
        )

        hvj = render_hvj_heatmaps(self.crop_size, self.crop_size, lbl, sigma=self.sigma)
        rgb_t = torch.from_numpy(
            np.ascontiguousarray(img.transpose(2, 0, 1)).astype(np.float32) / 255.0
        )
        hvj_t = torch.from_numpy(hvj)
        return rgb_t, hvj_t


def heatmap_loss(
    logits: torch.Tensor,
    target: torch.Tensor,
    *,
    teacher_probs: torch.Tensor | None = None,
    distill_weight: float = 0.5,
) -> torch.Tensor:
    """Combined BCE-with-logits, probability MSE, and optional teacher distillation."""
    bce = F.binary_cross_entropy_with_logits(logits, target)
    probs = torch.sigmoid(logits)
    mse = F.mse_loss(probs, target)
    loss = bce + mse
    if teacher_probs is not None:
        loss = (1.0 - distill_weight) * loss + distill_weight * F.mse_loss(
            probs, teacher_probs
        )
    return loss


@dataclass(frozen=True)
class EvalMetrics:
    mean_dx_err: float
    mean_dy_err: float
    mean_ox_err: float
    mean_oy_err: float
    harmonic_err_rate: float
    mean_conf: float


def _wrapped_phase_err(pred: float, target: float, pitch: float) -> float:
    diff = abs((pred - target) % pitch)
    return min(diff, pitch - diff)


@torch.no_grad()
def evaluate_model(
    model: GridHeatmapNet,
    val_maps: list[LoadedMap],
    *,
    eval_size: int = 512,
    device: torch.device,
    debug_dir: Path | None = None,
) -> EvalMetrics:
    """Run model + ``solve_hvj`` on validation maps and return aggregate metrics."""
    model.eval()
    dx_errs: list[float] = []
    dy_errs: list[float] = []
    ox_errs: list[float] = []
    oy_errs: list[float] = []
    harmonics = 0
    confs: list[float] = []

    if debug_dir is not None:
        debug_dir.mkdir(parents=True, exist_ok=True)

    for item in val_maps:
        h, w = item.rgb.shape[:2]
        cw, ch = round(w * 0.75), round(h * 0.75)
        x0, y0 = (w - cw) // 2, (h - ch) // 2
        img, lbl = crop_sample(item.rgb, item.label, x0=x0, y0=y0, crop_w=cw, crop_h=ch)
        img, lbl = rescale_sample(img, lbl, new_w=eval_size, new_h=eval_size)

        x = torch.from_numpy(
            np.ascontiguousarray(img.transpose(2, 0, 1)).astype(np.float32) / 255.0
        ).unsqueeze(0)
        pred_hvj = model.predict_probs(x.to(device)).squeeze(0).cpu().numpy()
        res = solve_hvj(pred_hvj)

        dx_err = abs(res.dx - lbl.dx)
        dy_err = abs(res.dy - lbl.dy)
        dx_errs.append(dx_err)
        dy_errs.append(dy_err)
        ox_errs.append(_wrapped_phase_err(res.ox, lbl.ox, lbl.dx))
        oy_errs.append(_wrapped_phase_err(res.oy, lbl.oy, lbl.dy))
        confs.append(res.confidence)
        if dx_err > 0.25 * lbl.dx or dy_err > 0.25 * lbl.dy:
            harmonics += 1

        if debug_dir is not None:
            pred_lbl = GridLabel(dx=res.dx, dy=res.dy, ox=res.ox, oy=res.oy)
            panel = render_diagnostic_panel(img, pred_lbl, pred_hvj)
            panel.save(debug_dir / f"{item.sample.path.stem}_pred.png")

    n = max(1, len(val_maps))
    return EvalMetrics(
        mean_dx_err=float(np.mean(dx_errs)) if dx_errs else 0.0,
        mean_dy_err=float(np.mean(dy_errs)) if dy_errs else 0.0,
        mean_ox_err=float(np.mean(ox_errs)) if ox_errs else 0.0,
        mean_oy_err=float(np.mean(oy_errs)) if oy_errs else 0.0,
        harmonic_err_rate=harmonics / n,
        mean_conf=float(np.mean(confs)) if confs else 0.0,
    )
