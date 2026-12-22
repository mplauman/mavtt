"""Held-out regression gate for candidate ONNX grid estimators."""

from __future__ import annotations

import json
import shutil
from dataclasses import asdict, dataclass
from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort
from PIL import Image

from mavtt_ml.dataset import MapSample, crop_sample, rescale_sample
from mavtt_ml.manifest import NegativeSample
from mavtt_ml.solver import solve_hvj
from mavtt_ml.version import MODEL_CONTRACT, model_version


@dataclass(frozen=True)
class GateMetrics:
    mean_dx_err: float
    mean_dy_err: float
    mean_ox_err: float
    mean_oy_err: float
    harmonic_err_rate: float
    neg_fp_rate: float
    mean_conf: float
    num_gridded: int
    num_negatives: int


@dataclass(frozen=True)
class GateThresholds:
    max_harmonic_err_rate: float = 0.25
    max_neg_fp_rate: float = 0.15
    pitch_regression_tol_px: float = 0.5
    phase_regression_tol_px: float = 0.5
    harmonic_regression_tol: float = 0.05


def _wrapped_phase_err(pred: float, target: float, pitch: float) -> float:
    diff = abs((pred - target) % pitch)
    return min(diff, pitch - diff)


def _infer_center_crop(
    session: ort.InferenceSession, path: Path, size: int
) -> tuple[np.ndarray, float, float]:
    with Image.open(path) as im:
        rgb = np.asarray(im.convert("RGB"))
    h, w = rgb.shape[:2]
    cw, ch = max(1, round(w * 0.75)), max(1, round(h * 0.75))
    x0, y0 = (w - cw) // 2, (h - ch) // 2
    crop = rgb[y0 : y0 + ch, x0 : x0 + cw]
    resized = np.asarray(
        Image.fromarray(crop).resize((size, size), Image.Resampling.BILINEAR),
        dtype=np.uint8,
    )
    x = (resized.transpose(2, 0, 1).astype(np.float32) / 255.0)[None, ...]
    hvj = session.run(["hvj"], {"rgb": x})[0][0]
    return hvj, size / cw, size / ch


def evaluate_onnx(
    onnx_path: Path,
    gridded: list[MapSample],
    negatives: list[NegativeSample] | None = None,
    *,
    eval_size: int = 512,
    min_pitch: int = 8,
    max_pitch: int = 256,
    confidence_threshold: float = 0.25,
) -> GateMetrics:
    """Evaluate an ONNX model on held-out gridded and negative maps."""
    session = ort.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])
    dx_errs: list[float] = []
    dy_errs: list[float] = []
    ox_errs: list[float] = []
    oy_errs: list[float] = []
    confs: list[float] = []
    harmonics = 0

    for sample in gridded:
        with Image.open(sample.path) as im:
            rgb = np.asarray(im.convert("RGB"))
        h, w = rgb.shape[:2]
        cw, ch = max(1, round(w * 0.75)), max(1, round(h * 0.75))
        x0, y0 = (w - cw) // 2, (h - ch) // 2
        img, lbl = crop_sample(rgb, sample.label, x0=x0, y0=y0, crop_w=cw, crop_h=ch)
        img, lbl = rescale_sample(img, lbl, new_w=eval_size, new_h=eval_size)

        x = (img.transpose(2, 0, 1).astype(np.float32) / 255.0)[None, ...]
        hvj = session.run(["hvj"], {"rgb": x})[0][0]
        res = solve_hvj(
            hvj,
            min_pitch=min_pitch,
            max_pitch=max_pitch,
            confidence_threshold=confidence_threshold,
        )

        dx_err = abs(res.dx - lbl.dx)
        dy_err = abs(res.dy - lbl.dy)
        dx_errs.append(dx_err)
        dy_errs.append(dy_err)
        ox_errs.append(_wrapped_phase_err(res.ox, lbl.ox, lbl.dx))
        oy_errs.append(_wrapped_phase_err(res.oy, lbl.oy, lbl.dy))
        confs.append(res.confidence)
        if dx_err > 0.25 * lbl.dx or dy_err > 0.25 * lbl.dy:
            harmonics += 1

    neg_list = negatives or []
    fps = 0
    for neg in neg_list:
        hvj, _, _ = _infer_center_crop(session, neg.path, eval_size)
        if solve_hvj(
            hvj,
            min_pitch=min_pitch,
            max_pitch=max_pitch,
            confidence_threshold=confidence_threshold,
        ).is_valid:
            fps += 1

    return GateMetrics(
        mean_dx_err=float(np.mean(dx_errs)) if dx_errs else 0.0,
        mean_dy_err=float(np.mean(dy_errs)) if dy_errs else 0.0,
        mean_ox_err=float(np.mean(ox_errs)) if ox_errs else 0.0,
        mean_oy_err=float(np.mean(oy_errs)) if oy_errs else 0.0,
        harmonic_err_rate=harmonics / max(1, len(gridded)),
        neg_fp_rate=fps / max(1, len(neg_list)) if neg_list else 0.0,
        mean_conf=float(np.mean(confs)) if confs else 0.0,
        num_gridded=len(gridded),
        num_negatives=len(neg_list),
    )


def check_regression_gate(
    candidate: GateMetrics,
    *,
    baseline: GateMetrics | None = None,
    thresholds: GateThresholds = GateThresholds(),
) -> list[str]:
    """Return a list of failure reasons (empty means the gate passed)."""
    reasons: list[str] = []
    if candidate.harmonic_err_rate > thresholds.max_harmonic_err_rate:
        reasons.append(
            f"harmonic_err_rate {candidate.harmonic_err_rate:.2%} > "
            f"{thresholds.max_harmonic_err_rate:.2%}"
        )
    if (
        candidate.num_negatives > 0
        and candidate.neg_fp_rate > thresholds.max_neg_fp_rate
    ):
        reasons.append(
            f"neg_fp_rate {candidate.neg_fp_rate:.2%} > "
            f"{thresholds.max_neg_fp_rate:.2%}"
        )

    if baseline is not None:
        cand_pitch = 0.5 * (candidate.mean_dx_err + candidate.mean_dy_err)
        base_pitch = 0.5 * (baseline.mean_dx_err + baseline.mean_dy_err)
        if cand_pitch > base_pitch + thresholds.pitch_regression_tol_px:
            reasons.append(
                f"pitch error regressed: {cand_pitch:.2f} > {base_pitch:.2f} + "
                f"{thresholds.pitch_regression_tol_px:.2f}"
            )
        cand_phase = 0.5 * (candidate.mean_ox_err + candidate.mean_oy_err)
        base_phase = 0.5 * (baseline.mean_ox_err + baseline.mean_oy_err)
        if cand_phase > base_phase + thresholds.phase_regression_tol_px:
            reasons.append(
                f"phase error regressed: {cand_phase:.2f} > {base_phase:.2f} + "
                f"{thresholds.phase_regression_tol_px:.2f}"
            )
        if (
            candidate.harmonic_err_rate
            > baseline.harmonic_err_rate + thresholds.harmonic_regression_tol
        ):
            reasons.append(
                f"harmonic rate regressed: {candidate.harmonic_err_rate:.2%} > "
                f"{baseline.harmonic_err_rate:.2%} + "
                f"{thresholds.harmonic_regression_tol:.2%}"
            )

    return reasons


def _read_onnx_version(onnx_path: Path) -> tuple[str, str]:
    onnx_model = onnx.load(str(onnx_path), load_external_data=False)
    props = {entry.key: entry.value for entry in onnx_model.metadata_props}
    version = props.get("model_version") or model_version()
    contract = props.get("model_contract") or MODEL_CONTRACT
    return contract, version


def promote_local_bundle(
    candidate_onnx: Path,
    metrics: GateMetrics,
    promote_dir: Path,
    *,
    infer_size: int = 512,
    min_pitch: int = 8,
    max_pitch: int = 256,
    confidence_threshold: float = 0.25,
) -> Path:
    """Copy winning ONNX artifact into ``<promote_dir>/<contract>/<YYYYMMDD>/``."""
    contract, version = _read_onnx_version(candidate_onnx)
    date_part = version.split("-", 1)[1] if "-" in version else version
    bundle_dir = promote_dir / contract / date_part
    bundle_dir.mkdir(parents=True, exist_ok=True)
    dest_onnx = bundle_dir / candidate_onnx.name
    shutil.copy2(candidate_onnx, dest_onnx)

    payload = {
        "model_version": version,
        "infer_size": infer_size,
        "min_pitch": min_pitch,
        "max_pitch": max_pitch,
        "confidence_threshold": confidence_threshold,
        **asdict(metrics),
    }
    (bundle_dir / "eval_metrics.json").write_text(
        json.dumps(payload, indent=2) + "\n",
        encoding="utf-8",
    )
    card = (
        "# mavtt Grid Estimator\n\n"
        f"- Version: `{version}`\n"
        f"- Artifact: `{candidate_onnx.name}`\n"
        f"- Gridded val maps: {metrics.num_gridded}\n"
        f"- Negative val maps: {metrics.num_negatives}\n"
        f"- Mean pitch error (dx, dy): "
        f"({metrics.mean_dx_err:.2f}, {metrics.mean_dy_err:.2f}) px\n"
        f"- Mean phase error (ox, oy): "
        f"({metrics.mean_ox_err:.2f}, {metrics.mean_oy_err:.2f}) px\n"
        f"- Harmonic error rate: {metrics.harmonic_err_rate:.2%}\n"
        f"- Negative FP rate: {metrics.neg_fp_rate:.2%}\n"
        f"- Mean confidence: {metrics.mean_conf:.3f}\n"
    )
    (bundle_dir / "model_card.md").write_text(card, encoding="utf-8")
    return dest_onnx
