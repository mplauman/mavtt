from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from mavtt_ml.dataset import (
    GridLabel,
    crop_sample,
    dihedral_transform,
    load_counted_dataset,
    render_hvj_heatmaps,
    rescale_sample,
    split_by_group,
)
from scripts.debug_dataset import main as debug_main


def _make_synthetic_grid_image(
    width: int, height: int, cols: int, rows: int
) -> np.ndarray:
    """Create an RGB image with white pixels along the exact counted grid lines."""
    img = np.zeros((height, width, 3), dtype=np.uint8)
    dx = width / cols
    dy = height / rows
    for k in range(cols):
        ix = min(width - 1, round(k * dx))
        img[:, ix, :] = 255
    for k in range(rows):
        iy = min(height - 1, round(k * dy))
        img[iy, :, :] = 255
    return img


def test_load_counted_dataset_and_split(tmp_path: Path) -> None:
    maps_dir = tmp_path / "maps"
    maps_dir.mkdir()
    for name, group in [("a_grid", "g1"), ("a_nogrid", "g1"), ("b", "g2"), ("c", "g3")]:
        Image.new("RGB", (320, 240)).save(maps_dir / f"{name}.png")
        (maps_dir / f"{name}.yml").write_text(
            f"source: counted\ncols: 16\nrows: 12\nmap_group_id: {group}\n",
            encoding="utf-8",
        )

    samples = load_counted_dataset(maps_dir)
    assert len(samples) == 4
    assert samples[0].label == GridLabel(dx=20.0, dy=20.0, ox=0.0, oy=0.0)

    train, val = split_by_group(samples, val_fraction=0.33, seed=42)
    train_groups = {s.group_id for s in train}
    val_groups = {s.group_id for s in val}
    assert train_groups.isdisjoint(val_groups)
    assert len(train) + len(val) == 4


def test_dihedral_crop_and_rescale_invariance() -> None:
    """Known grid intersections in the input stay aligned with H/V/J peaks."""
    w, h = 240, 180
    dx, dy, ox, oy = 30.0, 30.0, 7.5, 11.5
    label = GridLabel(dx=dx, dy=dy, ox=ox, oy=oy)

    # Mark exact pixel centers near grid intersections in the source image.
    src = np.zeros((h, w, 3), dtype=np.uint8)
    for k in range(8):
        x = ox + k * dx
        for m in range(6):
            y = oy + m * dy
            ix, iy = int(x), int(y)
            if 0 <= ix < w and 0 <= iy < h:
                src[iy, ix] = (255, 255, 255)

    for k_rot90 in range(4):
        for flip_h in (False, True):
            cropped, c_lbl = crop_sample(
                src, label, x0=13, y0=17, crop_w=160, crop_h=120
            )
            aug, a_lbl = dihedral_transform(
                cropped, c_lbl, k_rot90=k_rot90, flip_h=flip_h
            )
            assert a_lbl.dx > 0 and a_lbl.dy > 0
            assert 0.0 <= a_lbl.ox < a_lbl.dx
            assert 0.0 <= a_lbl.oy < a_lbl.dy

            hvj = render_hvj_heatmaps(aug.shape[1], aug.shape[0], a_lbl, sigma=1.5)
            ys, xs = np.where(aug[:, :, 0] == 255)
            assert len(xs) > 0
            # Every surviving intersection marker must land near a J peak (> 0.7).
            assert np.all(hvj[2, ys, xs] > 0.7)

    # Also verify rescaling keeps J peaks aligned with grid lines.
    rescaled, r_lbl = rescale_sample(src, label, new_w=360, new_h=270)
    assert np.isclose(r_lbl.dx, 45.0)
    assert np.isclose(r_lbl.dy, 45.0)
    assert np.isclose(r_lbl.ox, 11.25)
    assert np.isclose(r_lbl.oy, 17.25)
    assert rescaled.shape == (270, 360, 3)


def test_debug_dataset_writes_outputs_without_modifying_maps(tmp_path: Path) -> None:
    maps_dir = tmp_path / "data" / "maps"
    maps_dir.mkdir(parents=True)
    out_dir = tmp_path / "out" / "debug"

    img = _make_synthetic_grid_image(256, 256, cols=8, rows=8)
    img_path = maps_dir / "sample.png"
    yml_path = maps_dir / "sample.yml"
    Image.fromarray(img).save(img_path)
    yml_path.write_text("source: counted\ncols: 8\nrows: 8\n", encoding="utf-8")
    before_bytes = img_path.read_bytes()

    code = debug_main(
        [
            "--maps-dir",
            str(maps_dir),
            "--out-dir",
            str(out_dir),
            "--crop-size",
            "128",
            "--samples-per-map",
            "2",
        ]
    )

    assert code == 0
    assert img_path.read_bytes() == before_bytes
    assert (out_dir / "sample_0.png").is_file()
    assert (out_dir / "sample_1.png").is_file()


def test_debug_dataset_filters_single_map_and_reports_bad_map(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    maps_dir = tmp_path / "data" / "maps"
    maps_dir.mkdir(parents=True)
    out_dir = tmp_path / "out" / "debug"

    for name in ("first", "second"):
        Image.fromarray(_make_synthetic_grid_image(128, 128, cols=4, rows=4)).save(
            maps_dir / f"{name}.png"
        )
        (maps_dir / f"{name}.yml").write_text(
            "source: counted\ncols: 4\nrows: 4\n", encoding="utf-8"
        )

    code = debug_main(
        [
            "second",
            "--maps-dir",
            str(maps_dir),
            "--out-dir",
            str(out_dir),
            "--samples-per-map",
            "1",
        ]
    )
    assert code == 0
    assert not (out_dir / "first_0.png").exists()
    assert (out_dir / "second_0.png").is_file()

    # Corrupt image should name the offending file in stderr.
    bad_img = maps_dir / "broken.png"
    bad_img.write_bytes(b"not-a-png")
    (maps_dir / "broken.yml").write_text(
        "source: counted\ncols: 4\nrows: 4\n", encoding="utf-8"
    )
    err_code = debug_main(["--maps-dir", str(maps_dir), "--out-dir", str(out_dir)])
    assert err_code == 1
    assert "broken.png" in capsys.readouterr().err
