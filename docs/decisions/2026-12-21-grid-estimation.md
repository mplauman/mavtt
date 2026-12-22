# Grid estimation in the backend

Date: 2026-12-21
Status: Accepted (Refined)

## Context

`ml/` exports ONNX models (`hvj-YYYYMMDD`) that predict dense `H`/`V`/`J` grid
heatmaps. The Rust backend needs to load an optional model when present, run
inference without blocking the WebSocket loop, and fall back to manual
alignment when no model is mounted or confidence is low.

## Decision

- **Pure-Rust inference via `tract-onnx`** (`default-features = false`), keeping
  the distroless runtime free of C++ ONNX Runtime shared libraries.
- **Model discovery at `/models/<contract>/<YYYYMMDD>/`** (`MODELS_DIR`,
  defaulting to `/models`), loading the newest `YYYYMMDD` directory under `hvj/`
  (`grid_estimator.onnx` or `grid_estimator.int8.onnx`). If missing, estimation
  is disabled with no error.
- **Best-effort initial alignment on `PUT /api/map`:** Inference and the
  deterministic `solve_hvj` post-processor run inside `spawn_blocking` when a
  map is uploaded. Low-confidence predictions fall back to identity (`Grid::default()`).
- **Correction tracking in `StoredMap`:** When a map receives a machine
  estimate, `estimated_transform` and `estimated_confidence` preserve it
  alongside `grid`. `grid_edited` is set to `true` whenever a human changes
  `grid.transform` (whether or not a machine estimate was present), preserving
  both any original estimate/confidence and the final transform for future
  training without logging every intermediate edit.
- **Local dev integration:** `compose.yaml` mounts `./ml/out/promoted` onto
  `/models:ro` for `backend`.

## Consequences

- `backend/` stays decoupled from Python and external model registries.
- Both local dev (`ml/` -> `compose.yaml`) and Kubernetes (PVC / manual upload
  onto `/models`) use the same directory contract.
