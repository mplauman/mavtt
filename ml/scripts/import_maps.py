"""Import counted battlemap images into the local ML dataset with YAML sidecars."""

from __future__ import annotations

import argparse
import os
import shutil
import sys
from pathlib import Path

ML_ROOT = Path(__file__).resolve().parent.parent


def default_dest() -> Path:
    data_dir = os.environ.get("MAVTT_DATA_DIR")
    base = Path(data_dir) if data_dir else ML_ROOT / "data"
    return base / "maps"


def positive_int(value: str) -> int:
    parsed = int(value)
    if parsed <= 0:
        raise argparse.ArgumentTypeError("must be a positive integer")
    return parsed


def import_map(
    src: Path, dest_dir: Path, *, rows: int, cols: int, keep: bool = False
) -> Path:
    """Move (or copy with ``keep``) a map image to ``dest_dir`` with its sidecar."""
    if not src.is_file():
        raise FileNotFoundError(f"not a file: {src}")

    dest_dir.mkdir(parents=True, exist_ok=True)
    dest_image = dest_dir / src.name
    if keep:
        shutil.copy2(src, dest_image)
    else:
        shutil.move(src, dest_image)

    sidecar = dest_image.with_suffix(".yml")
    sidecar.write_text(
        f"source: counted\ncols: {cols}\nrows: {rows}\n",
        encoding="utf-8",
    )
    return dest_image


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="import-maps",
        description=(
            "Move (or copy with --keep) map images into the dataset and write "
            "counted-grid sidecars."
        ),
    )
    parser.add_argument("files", nargs="+", type=Path, help="Map image files to import")
    parser.add_argument("--rows", required=True, type=positive_int, help="Grid rows")
    parser.add_argument("--cols", required=True, type=positive_int, help="Grid columns")
    parser.add_argument(
        "--dest",
        type=Path,
        default=None,
        help="Destination directory (default: $MAVTT_DATA_DIR/maps or ml/data/maps)",
    )
    parser.add_argument(
        "--keep",
        action="store_true",
        help="Copy source files instead of moving them",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    dest_dir = args.dest if args.dest is not None else default_dest()

    for src in args.files:
        try:
            dest_image = import_map(
                src, dest_dir, rows=args.rows, cols=args.cols, keep=args.keep
            )
        except FileNotFoundError as exc:
            print(f"error: {exc}", file=sys.stderr)
            return 1
        print(f"imported {dest_image}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
