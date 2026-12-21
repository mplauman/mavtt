from __future__ import annotations

from pathlib import Path

import pytest

from scripts.import_maps import import_map, main


def test_import_map_moves_image_and_writes_sidecar(tmp_path: Path) -> None:
    src = tmp_path / "src" / "crypt.png"
    src.parent.mkdir()
    src.write_bytes(b"fake-png")
    dest = tmp_path / "data" / "maps"

    out = import_map(src, dest, rows=24, cols=32)

    assert not src.exists()
    assert out == dest / "crypt.png"
    assert out.read_bytes() == b"fake-png"
    assert (dest / "crypt.yml").read_text(encoding="utf-8") == (
        "source: counted\ncols: 32\nrows: 24\n"
    )


def test_main_keep_copies_without_removing_source(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    src = tmp_path / "downloads" / "crypt.png"
    src.parent.mkdir()
    src.write_bytes(b"fake-png")
    data_dir = tmp_path / "data"
    monkeypatch.setenv("MAVTT_DATA_DIR", str(data_dir))

    code = main([str(src), "--rows", "24", "--cols", "32", "--keep"])

    assert code == 0
    assert src.exists()
    assert (data_dir / "maps" / "crypt.png").read_bytes() == b"fake-png"
    assert (data_dir / "maps" / "crypt.yml").read_text(encoding="utf-8") == (
        "source: counted\ncols: 32\nrows: 24\n"
    )


def test_main_imports_multiple_files_and_uses_env_dest(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    src_dir = tmp_path / "downloads"
    src_dir.mkdir()
    (src_dir / "a.png").write_bytes(b"a")
    (src_dir / "b.jpg").write_bytes(b"b")
    data_dir = tmp_path / "data"
    monkeypatch.setenv("MAVTT_DATA_DIR", str(data_dir))

    code = main(
        [str(src_dir / "a.png"), str(src_dir / "b.jpg"), "--rows", "32", "--cols", "32"]
    )

    assert code == 0
    assert (data_dir / "maps" / "a.png").exists()
    assert (data_dir / "maps" / "b.jpg").exists()
    assert (data_dir / "maps" / "a.yml").read_text(encoding="utf-8") == (
        "source: counted\ncols: 32\nrows: 32\n"
    )


def test_main_rejects_nonpositive_dimensions(tmp_path: Path) -> None:
    img = tmp_path / "map.png"
    img.write_bytes(b"x")

    with pytest.raises(SystemExit):
        main([str(img), "--rows", "0", "--cols", "32"])


def test_main_errors_on_missing_file(tmp_path: Path) -> None:
    code = main([str(tmp_path / "missing.png"), "--rows", "32", "--cols", "32"])
    assert code == 1
