"""Model contract and date-based version helpers.

Artifacts are tagged ``<contract>-YYYYMMDD`` (currently ``hvj-YYYYMMDD``),
where ``<contract>`` identifies the ONNX I/O contract and ``YYYYMMDD`` is the
UTC run date.
"""

from __future__ import annotations

from datetime import UTC, date, datetime

MODEL_CONTRACT = "hvj"


def model_version(build_date: date | None = None) -> str:
    """Return ``<contract>-YYYYMMDD`` version string (UTC today by default)."""
    day = build_date if build_date is not None else datetime.now(UTC).date()
    return f"{MODEL_CONTRACT}-{day.strftime('%Y%m%d')}"
