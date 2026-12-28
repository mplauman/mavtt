# Legacy ONNX exporter for ML pipelines

Date: 2026-12-28
Status: Superseded by [ONNX exporter (revised)](2026-12-28-onnx-exporter-revised.md)

## Context

`ml/` exports trained PyTorch models to ONNX for inference in the Rust backend
via `tract-onnx` (see [grid estimation](2026-12-21-grid-estimation.md)). In
PyTorch 2.5+, `torch.onnx.export` provides two exporters:

- **`dynamo=True`** (`torch.export` + `onnxscript` decompositions): takes ~11s
  per export on `GridHeatmapNet` (`mobilenetv3_small_100`) and writes external
  `.onnx.data` weight files during export before metadata re-saving.
- **`dynamo=False`** (legacy TorchScript ONNX exporter): takes ~0.34s per
  export, writes a single self-contained `.onnx` file, and emits deprecation
  warnings stating the legacy exporter will be removed in a future PyTorch
  release.

`tract-onnx` only reads the exported ONNX graph (`rgb` → `hvj`, opset 18,
dynamic axes) and does not require `dynamo=True`.

## Decision

- **Default [`export_to_onnx`](../../ml/src/mavtt_ml/export_onnx.py) to
  `dynamo=False`.** Accept the PyTorch deprecation warnings for now to keep
  exports fast (~0.34s instead of ~11s) and avoid unnecessary test/pipeline
  overhead.
- **Keep `dynamo` as an explicit parameter** on `export_to_onnx` so switching
  back to `dynamo=True` (or migrating once PyTorch removes the legacy exporter)
  is a one-line change.

## Alternatives considered

- **Keep `dynamo=True` everywhere and mock/patch around it in tests.** Rejected:
  adds test-only patching complexity and slows down `train-grid` and
  `run-pipeline` runs for no backend or model-quality benefit.
- **Keep `dynamo=True` everywhere and pay ~11s per export.** Rejected: slows
  local iteration and CI (~11s per export vs ~0.34s) solely to silence a
  deprecation warning.

## Consequences

- `torch.onnx.export` emits legacy-exporter deprecation warnings during training
  and ONNX export tests; these are expected and safe to ignore.
- Upgrading to a future PyTorch release that removes `dynamo=False` will require
  switching `export_to_onnx` back to `dynamo=True` (and verifying `tract-onnx`
  compatibility with its emitted graph).
