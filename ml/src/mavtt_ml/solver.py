"""Deterministic 1D-projection + harmonic-safe solver for H/V/J heatmaps."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np


@dataclass(frozen=True)
class AxisDiagnostics:
    """Intermediate 1D curves for one axis, used for diagnostic plotting."""

    profile: np.ndarray
    autocorr: np.ndarray
    pitch: float
    phase: float
    confidence: float


@dataclass(frozen=True)
class SolverResult:
    """Estimated grid parameters and confidence from H/V/J heatmaps."""

    dx: float
    dy: float
    ox: float
    oy: float
    confidence: float
    is_valid: bool
    x_diag: AxisDiagnostics
    y_diag: AxisDiagnostics


def _normalized_autocorr(profile: np.ndarray, max_lag: int) -> np.ndarray:
    """Compute unbiased normalized autocorrelation for lags ``0..max_lag``."""
    n = len(profile)
    centered = profile.astype(np.float64) - float(np.mean(profile))
    var = float(np.dot(centered, centered))
    if var < 1e-12:
        return np.zeros(max_lag + 1, dtype=np.float64)

    fft_len = 1 << (2 * n - 1).bit_length()
    spec = np.fft.rfft(centered, n=fft_len)
    raw = np.fft.irfft(spec * np.conj(spec), n=fft_len)[: max_lag + 1]
    counts = np.arange(n, n - max_lag - 1, -1, dtype=np.float64)
    # Normalize by variance per sample so R[0] == 1.0 and lag decay is compensated.
    return (raw / counts) / (var / n)


def _subpixel_peak(curve: np.ndarray, idx: int) -> float:
    """Parabolic interpolation around integer index ``idx``."""
    if idx <= 0 or idx >= len(curve) - 1:
        return float(idx)
    y0, y1, y2 = float(curve[idx - 1]), float(curve[idx]), float(curve[idx + 1])
    denom = y0 - 2.0 * y1 + y2
    if abs(denom) < 1e-12:
        return float(idx)
    delta = np.clip(0.5 * (y0 - y2) / denom, -0.5, 0.5)
    return float(idx + delta)


def _estimate_period(
    r_line: np.ndarray,
    r_junc: np.ndarray,
    *,
    min_pitch: int,
    max_pitch: int,
) -> tuple[float, float, np.ndarray]:
    """Pick fundamental period ``d`` while guarding against 2x and 0.5x harmonics."""
    r_comb = 0.6 * r_line + 0.4 * r_junc
    n_lags = len(r_comb)
    hi = min(max_pitch, n_lags - 1)
    if hi <= min_pitch:
        return float(min_pitch), 0.0, r_comb

    best_score = -1e9
    best_lag = min_pitch

    for d in range(min_pitch, hi + 1):
        score = 0.55 * float(r_comb[d])
        if 2 * d < n_lags:
            score += 0.30 * float(r_comb[2 * d])
        if 3 * d < n_lags:
            score += 0.15 * float(r_comb[3 * d])

        # Guard against k*x harmonic locking (2x, 3x, 4x, 5x, ...): if any d/m
        # already has strong support, d is a multiple of a smaller fundamental.
        sub_peaks: list[float] = []
        max_m = max(2, d // min_pitch)
        for m in range(2, max_m + 1):
            center = round(d / m)
            if center < min_pitch:
                continue
            lo_s = max(min_pitch, center - 1)
            hi_s = min(hi, center + 1)
            sub_peaks.append(float(np.max(r_comb[lo_s : hi_s + 1])))
        if sub_peaks:
            strongest_sub = max(sub_peaks)
            if strongest_sub > 0.55 * max(float(r_comb[d]), 1e-6):
                score -= 0.6 * strongest_sub

        if score > best_score:
            best_score = score
            best_lag = d

    pitch = _subpixel_peak(r_comb, best_lag)
    return pitch, max(0.0, float(r_comb[best_lag])), r_comb


def _estimate_phase(
    profile: np.ndarray, pitch: float, *, sigma: float = 1.5
) -> tuple[float, float]:
    """Find sub-pixel phase ``o in [0, pitch)`` maximizing Gaussian comb overlap."""
    n = len(profile)
    xs = np.arange(n, dtype=np.float64) + 0.5
    n_cand = max(32, int(np.ceil(pitch * 8)))
    phases = np.linspace(0.0, pitch, n_cand, endpoint=False)

    # Vectorized comb evaluation: (n_cand, n)
    dist = ((xs[None, :] - phases[:, None] + 0.5 * pitch) % pitch) - 0.5 * pitch
    weights = np.exp(-0.5 * (dist / sigma) ** 2)
    scores = weights @ profile.astype(np.float64)

    best_idx = int(np.argmax(scores))
    best_phase = float(phases[best_idx])
    peak = float(scores[best_idx])
    median = float(np.median(scores))
    prominence = (peak - median) / max(peak, 1e-6)
    return best_phase % pitch, float(np.clip(prominence, 0.0, 1.0))


def _solve_axis(
    line_map: np.ndarray,
    junc_map: np.ndarray,
    *,
    axis: int,
    min_pitch: int,
    max_pitch: int,
) -> AxisDiagnostics:
    reduce_axis = 0 if axis == 0 else 1
    p_line = line_map.mean(axis=reduce_axis).astype(np.float64)
    p_junc = junc_map.mean(axis=reduce_axis).astype(np.float64)

    # Normalize junction profile to match line profile scale.
    j_scale = float(p_line.max()) / max(float(p_junc.max()), 1e-6)
    profile = 0.65 * p_line + 0.35 * (p_junc * j_scale)

    max_lag = min(max_pitch * 3, len(profile) // 2)
    r_line = _normalized_autocorr(p_line, max_lag)
    r_junc = _normalized_autocorr(p_junc, max_lag)

    pitch, ac_peak, r_comb = _estimate_period(
        r_line, r_junc, min_pitch=min_pitch, max_pitch=max_pitch
    )
    phase, phase_prom = _estimate_phase(profile, pitch)

    # Energy gate: reject near-zero / flat heatmaps.
    energy = float(np.clip(float(p_line.max()) * 2.0, 0.0, 1.0))
    confidence = float(np.clip(ac_peak * phase_prom * energy, 0.0, 1.0))

    return AxisDiagnostics(
        profile=profile,
        autocorr=r_comb,
        pitch=pitch,
        phase=phase,
        confidence=confidence,
    )


def solve_hvj(
    hvj: np.ndarray,
    *,
    min_pitch: int = 8,
    max_pitch: int = 256,
    confidence_threshold: float = 0.25,
) -> SolverResult:
    """Estimate ``(dx, dy, ox, oy)`` and confidence from ``(3, H, W)`` H/V/J maps."""
    if hvj.ndim != 3 or hvj.shape[0] != 3:
        raise ValueError(f"expected (3, H, W) H/V/J array, got {hvj.shape}")
    if not np.all(np.isfinite(hvj)):
        hvj = np.nan_to_num(hvj, nan=0.0, posinf=1.0, neginf=0.0)

    h_map, v_map, j_map = hvj[0], hvj[1], hvj[2]
    x_diag = _solve_axis(v_map, j_map, axis=0, min_pitch=min_pitch, max_pitch=max_pitch)
    y_diag = _solve_axis(h_map, j_map, axis=1, min_pitch=min_pitch, max_pitch=max_pitch)

    confidence = float(0.5 * (x_diag.confidence + y_diag.confidence))
    return SolverResult(
        dx=x_diag.pitch,
        dy=y_diag.pitch,
        ox=x_diag.phase,
        oy=y_diag.phase,
        confidence=confidence,
        is_valid=confidence >= confidence_threshold,
        x_diag=x_diag,
        y_diag=y_diag,
    )
