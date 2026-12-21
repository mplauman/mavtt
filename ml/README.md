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

Python environments and scripts use [`uv`](https://docs.astral.sh/uv/):

```sh
cd ml && uv sync
```

For interactive debugging, activate the environment and set default paths:

```sh
source ml/env.sh
```

## Helper scripts

Helper scripts live in [scripts/](scripts/) and are exposed as commands in the
virtual environment:

```sh
# From ml/ with uv:
uv run import-maps ~/Downloads/* --rows 32 --cols 32

# Or directly after `source ml/env.sh`:
import-maps ~/Downloads/* --rows 32 --cols 32

# Render GT overlays and H/V/J heatmaps to ml/out/debug (leaves ml/data read-only):
debug-dataset

# Run the deterministic grid solver on synthetic/corrupted H/V/J heatmaps:
solve-debug

# Train the timm student model and export a local ONNX model to ml/out/train/:
train-grid

# Run the exported ONNX model + solver on any map image:
predict-grid ~/Downloads/some_map.png

# Run the held-out regression gate and promote a local artifact bundle:
gate-model ml/out/train/grid_estimator.onnx --promote-dir ml/out/promoted

# Or run train-grid -> gate-model -> local promotion in one command:
run-pipeline
```
