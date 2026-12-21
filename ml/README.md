# Machine learning

Training, evaluation, and export pipelines for assistive models used by
[mavtt](../). See [AGENTS.md](AGENTS.md) for ground rules and tooling, and the
[roadmap](../roadmap/README.md) for planned work.

## How it fits in

`ml/` is separate from the main application. It focuses solely on training and
exporting models for subsequent consumption in [backend](../backend/AGENTS.md).

Datasets, checkpoints, and trained weights are never committed to git, and
copyrighted assets are never redistributed with published models.

## Pipelines

No pipelines are implemented here yet; each pipeline added in the future will
live in its own module with its own dataset formats, diagnostics, and
evaluation metrics.

## Setup

Python environments and scripts use [`uv`](https://docs.astral.sh/uv/). Once a
project configuration is in place, run `uv sync` from `ml/`.
