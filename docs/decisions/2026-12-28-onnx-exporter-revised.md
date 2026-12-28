# ONNX exporter (revised)

Date: 2026-12-28
Status: Accepted

Replaces [legacy ONNX exporter](2026-12-28-onnx-exporter.md), which defaulted to
`dynamo=False` to speed up tests and accepted PyTorch's deprecation warnings.

## Context

PyTorch 2.9+ defaults `torch.onnx.export` to `dynamo=True` (`torch.export` +
`onnxscript` decompositions) and emits `DeprecationWarning` on `dynamo=False`
because the legacy TorchScript ONNX exporter will be removed in a future
release.

Using `dynamo=True` on the production `GridHeatmapNet` (`mobilenetv3_small_100`)
takes ~11s per export, which made tests slow when repeated across the test
suite. However, tests only verify training, export, gating, and CLI wiring—not
MobileNetV3 weights—so swapping in a minimal dummy `nn.Module` in tests cuts
`dynamo=True` export time to ~2s without reverting to the deprecated exporter.

## Decision

- **Use `dynamo=True` in [`export_to_onnx`](../../ml/src/mavtt_ml/export_onnx.py).**
  Production training and export stay warning-free and aligned with PyTorch's
  supported exporter.
- **Use dummy models in ML tests that exercise ONNX export or CLI wiring.**
  [`test_onnx_export_and_parity`](../../ml/tests/test_model.py) and
  [`test_run_pipeline_trains_gates_and_promotes_locally`](../../ml/tests/test_run_pipeline.py)
  use a minimal Conv+BN+SiLU+upsample network via `dummy_heatmap_net_cls`, while
  [`test_model_forward_and_tiny_train_step`](../../ml/tests/test_model.py)
  continues covering `GridHeatmapNet` itself.

## Alternatives considered

- **Keep `dynamo=False` and suppress or ignore deprecation warnings.** Rejected:
  leaves `ml/` on a soon-to-be-removed exporter and generates warning noise in
  test and training output.
- **Keep `GridHeatmapNet` (`mobilenetv3_small_100`) in every `dynamo=True` test.**
  Rejected: ~11s per export adds ~20s to CI for no additional coverage of
  pipeline mechanics.

## Consequences

- `uv run pytest`, `train-grid`, and `run-pipeline` run with zero PyTorch ONNX
  deprecation warnings.
- `train-grid` and `run-pipeline` still pay the ~11s `torch.export` cost when
  exporting the real `GridHeatmapNet` model during training runs.
