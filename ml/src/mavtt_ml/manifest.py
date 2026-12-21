"""Manifest loader and replay-slice mixing compatible with mavtt's API."""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from mavtt_ml.dataset import GridLabel, MapSample


@dataclass(frozen=True)
class NegativeSample:
    """A map without a valid grid (used to measure false-positive rate)."""

    path: Path
    width: int
    height: int
    group_id: str


def load_manifest(
    manifest_path: Path,
) -> tuple[list[MapSample], list[NegativeSample], dict[str, str]]:
    """Load gridded and negative samples from a JSON manifest file.

    Returns ``(gridded_samples, negative_samples, split_by_group)``.
    """
    raw = json.loads(manifest_path.read_text(encoding="utf-8"))
    records = raw["records"] if isinstance(raw, dict) else raw
    base_dir = manifest_path.parent

    gridded: list[MapSample] = []
    negatives: list[NegativeSample] = []
    splits: dict[str, str] = {}

    for rec in records:
        p = Path(rec["path"])
        if not p.is_absolute():
            p = base_dir / p
        width = int(rec["width"])
        height = int(rec["height"])
        group_id = str(rec.get("map_group_id") or rec.get("map_id") or p.stem)
        split = str(rec.get("split") or "train")
        splits[group_id] = split

        if rec.get("status") == "no_valid_grid":
            negatives.append(
                NegativeSample(path=p, width=width, height=height, group_id=group_id)
            )
            continue

        label = GridLabel(
            dx=float(rec["dx"]),
            dy=float(rec["dy"]),
            ox=float(rec.get("ox", 0.0)),
            oy=float(rec.get("oy", 0.0)),
        )
        gridded.append(
            MapSample(
                path=p,
                width=width,
                height=height,
                label=label,
                group_id=group_id,
            )
        )

    return gridded, negatives, splits


def mix_replay_samples(
    new_samples: list[MapSample],
    replay_samples: list[MapSample],
    *,
    replay_ratio: float = 0.3,
    seed: int = 0,
) -> list[MapSample]:
    """Mix a random replay slice of legacy training maps with ``new_samples``."""
    if not replay_samples or replay_ratio <= 0.0:
        return list(new_samples)
    if not new_samples:
        return list(replay_samples)

    n_replay = max(1, round(len(new_samples) * replay_ratio / (1.0 - replay_ratio)))
    n_replay = min(n_replay, len(replay_samples))
    rng = np.random.default_rng(seed)
    chosen_idx = rng.choice(len(replay_samples), size=n_replay, replace=False)
    return list(new_samples) + [replay_samples[int(i)] for i in chosen_idx]
