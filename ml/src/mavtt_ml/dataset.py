"""Read-only dataset loader, canonical grid labels, augmentations, and H/V/J targets."""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import yaml
from PIL import Image

# High-res battlemaps can exceed Pillow's ~179MP default decompression-bomb limit.
Image.MAX_IMAGE_PIXELS = None

IMAGE_EXTENSIONS = (".png", ".jpg", ".jpeg", ".webp")


@dataclass(frozen=True)
class GridLabel:
    """Grid parameters in continuous image coordinates ``[0, W] x [0, H]``.

    Pixel ``(ix, iy)`` has its center at ``(ix + 0.5, iy + 0.5)``. Vertical lines
    lie at ``ox + k * dx`` and horizontal lines at ``oy + k * dy``.
    """

    dx: float
    dy: float
    ox: float
    oy: float

    def __post_init__(self) -> None:
        if self.dx <= 0 or self.dy <= 0:
            raise ValueError(f"grid pitch must be positive, got ({self.dx}, {self.dy})")
        object.__setattr__(self, "ox", self.ox % self.dx)
        object.__setattr__(self, "oy", self.oy % self.dy)


@dataclass(frozen=True)
class MapSample:
    """Metadata for one labeled map image on disk."""

    path: Path
    width: int
    height: int
    label: GridLabel
    group_id: str


def _find_image_for_sidecar(sidecar: Path) -> Path | None:
    for ext in IMAGE_EXTENSIONS:
        candidate = sidecar.with_suffix(ext)
        if candidate.is_file():
            return candidate
    return None


def load_counted_dataset(maps_dir: Path) -> list[MapSample]:
    """Load counted-grid map samples from ``maps_dir`` without modifying it."""
    if not maps_dir.is_dir():
        return []

    samples: list[MapSample] = []
    for sidecar in sorted(maps_dir.glob("*.yml")):
        try:
            meta = yaml.safe_load(sidecar.read_text(encoding="utf-8"))
        except (OSError, yaml.YAMLError) as exc:
            raise RuntimeError(
                f"failed to read {sidecar}: {type(exc).__name__}: {exc}"
            ) from exc

        if not isinstance(meta, dict) or meta.get("source") != "counted":
            continue

        image_path = _find_image_for_sidecar(sidecar)
        if image_path is None:
            continue

        try:
            cols = int(meta["cols"])
            rows = int(meta["rows"])
            with Image.open(image_path) as im:
                width, height = im.size
        except Exception as exc:
            raise RuntimeError(
                f"failed to load {image_path} ({sidecar.name}): "
                f"{type(exc).__name__}: {exc}"
            ) from exc

        label = GridLabel(dx=width / cols, dy=height / rows, ox=0.0, oy=0.0)
        group_id = str(meta.get("map_group_id") or sidecar.stem)
        samples.append(
            MapSample(
                path=image_path,
                width=width,
                height=height,
                label=label,
                group_id=group_id,
            )
        )
    return samples


def split_by_group(
    samples: list[MapSample], *, val_fraction: float = 0.2, seed: int = 0
) -> tuple[list[MapSample], list[MapSample]]:
    """Split samples into ``(train, val)`` by ``group_id`` to prevent leakage."""
    if not 0.0 <= val_fraction <= 1.0:
        raise ValueError("val_fraction must be in [0, 1]")

    groups = sorted({s.group_id for s in samples})
    rng = np.random.default_rng(seed)
    shuffled = list(groups)
    rng.shuffle(shuffled)

    # Deterministic hash fallback only breaks ties; n_val is exact over groups.
    n_val = int(round(len(groups) * val_fraction))
    if val_fraction > 0 and len(groups) > 1 and n_val == 0:
        n_val = 1
    val_groups = set(shuffled[:n_val])

    train = [s for s in samples if s.group_id not in val_groups]
    val = [s for s in samples if s.group_id in val_groups]
    return train, val


def crop_sample(
    image: np.ndarray,
    label: GridLabel,
    *,
    x0: int,
    y0: int,
    crop_w: int,
    crop_h: int,
) -> tuple[np.ndarray, GridLabel]:
    """Crop ``image`` (H, W, C) to ``[x0, x0+crop_w) x [y0, y0+crop_h)``."""
    h, w = image.shape[:2]
    if x0 < 0 or y0 < 0 or x0 + crop_w > w or y0 + crop_h > h:
        raise ValueError(
            f"crop ({x0}, {y0}, {crop_w}, {crop_h}) out of bounds for {w}x{h}"
        )
    cropped = image[y0 : y0 + crop_h, x0 : x0 + crop_w].copy()
    new_label = GridLabel(
        dx=label.dx,
        dy=label.dy,
        ox=label.ox - x0,
        oy=label.oy - y0,
    )
    return cropped, new_label


def rescale_sample(
    image: np.ndarray, label: GridLabel, *, new_w: int, new_h: int
) -> tuple[np.ndarray, GridLabel]:
    """Resize ``image`` (H, W, C) to ``(new_w, new_h)`` and scale grid parameters."""
    h, w = image.shape[:2]
    if new_w <= 0 or new_h <= 0:
        raise ValueError("new_w and new_h must be positive")
    sx = new_w / w
    sy = new_h / h
    resized = np.asarray(
        Image.fromarray(image).resize((new_w, new_h), Image.Resampling.BILINEAR)
    )
    new_label = GridLabel(
        dx=label.dx * sx,
        dy=label.dy * sy,
        ox=label.ox * sx,
        oy=label.oy * sy,
    )
    return resized, new_label


def dihedral_transform(
    image: np.ndarray,
    label: GridLabel,
    *,
    k_rot90: int = 0,
    flip_h: bool = False,
) -> tuple[np.ndarray, GridLabel]:
    """Apply one of 8 dihedral orientations (``k_rot90`` CCW turns + optional H-flip).

    Always re-derives a positive-pitch label in the output pixel frame.
    """
    out = image
    cur = label
    h, w = out.shape[:2]

    if flip_h:
        out = np.ascontiguousarray(out[:, ::-1])
        cur = GridLabel(dx=cur.dx, dy=cur.dy, ox=w - cur.ox, oy=cur.oy)

    turns = k_rot90 % 4
    for _ in range(turns):
        h, w = out.shape[:2]
        out = np.ascontiguousarray(np.rot90(out, k=1))
        cur = GridLabel(dx=cur.dy, dy=cur.dx, ox=cur.oy, oy=w - cur.ox)

    return out, cur


def render_hvj_heatmaps(
    width: int, height: int, label: GridLabel, *, sigma: float = 1.5
) -> np.ndarray:
    """Render ``(3, height, width)`` float32 ``(H, V, J)`` Gaussian heatmaps."""
    xs = np.arange(width, dtype=np.float32) + 0.5
    ys = np.arange(height, dtype=np.float32) + 0.5

    dv = ((xs - label.ox + label.dx * 0.5) % label.dx) - label.dx * 0.5
    dh = ((ys - label.oy + label.dy * 0.5) % label.dy) - label.dy * 0.5

    inv_two_sig2 = -0.5 / (sigma * sigma)
    v_1d = np.exp(inv_two_sig2 * dv * dv)
    h_1d = np.exp(inv_two_sig2 * dh * dh)

    h_map = np.broadcast_to(h_1d[:, None], (height, width)).copy()
    v_map = np.broadcast_to(v_1d[None, :], (height, width)).copy()
    j_map = h_1d[:, None] * v_1d[None, :]
    return np.stack([h_map, v_map, j_map], axis=0).astype(np.float32)


def sample_seed(path: Path, base_seed: int = 0) -> int:
    """Stable per-file seed for reproducible debug crops."""
    digest = hashlib.sha256(f"{base_seed}:{path.name}".encode()).digest()
    return int.from_bytes(digest[:4], "big")
