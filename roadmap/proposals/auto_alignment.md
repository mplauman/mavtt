# `mavtt` Grid Auto-Alignment & Training Pipeline Specification

## 1. Objective & Scope
Implement an optional, memory-efficient automatic grid-alignment pipeline for `mavtt` (a self-hosted, single-pod/single-room Rust + PixiJS Virtual Tabletop). Grids are already 3×3 transforms set by hand in the alignment dialog; this adds estimation, with that dialog doubling as the training data source.

The system estimates pixel-space grid alignment parameters from digital battlemaps (e.g., Inkarnate, Dyson Logos, WotC).

---

## 2. Settled Requirements & Invariants

### A. Fitting the 3×3 Transform
* **Constrained Fitting by Default:** Constrain automated fitting on digital maps to **translation + scale** so noisy detections cannot introduce bogus shear or perspective warp. Allow wider affine/homography escalation only when explicitly enabled or when axis-aligned fit confidence is poor (e.g., camera photos of physical maps).

### B. Hybrid Inference & Deterministic Solver Pipeline
Do **not** regress `(dx, dy, ox, oy)` directly from raw RGB pixels with a small CNN. Split inference into two decoupled stages:
1. **Distilled Vision Model (ONNX):**
   * Compact `timm` student backbone (e.g., `MobileNetV3-Small` or `MobileOne-S0`) with a lightweight decoder head predicting dense spatial probability heatmaps for grid lines and intersections/vertices (`H`, `V`, `J` channels; extensible to multi-orientation hex channels later).
   * Exported to **ONNX** (`FP16`/`INT8`) for hardware-neutral, low-memory inference in Rust (`ort` or `tract`) without bundling PyTorch into `mavtt`.
2. **Deterministic Solver (`grid-solver` crate in Rust):**
   * Evaluates tiles/crops from the predicted heatmaps using 1D projections, autocorrelation/harmonic scoring, and phase maximization to extract pixel-space pitch `(dx, dy)`, phase offset `(ox, oy)`, the resulting 3×3 transform $M$, and a **confidence score**.
   * **Harmonic Guardrails:** Explicitly score multi-harmonic consistency and intersection (`J`) support to prevent `2x` and `0.5x` harmonic locking on cross-hatched (Dyson) or tiled/brick textures.
   * **Low-Confidence / Negative Fallback:** Return a confidence metric and fall back cleanly to sensible defaults when peak prominence or tile consensus is weak (e.g., `"no_valid_grid"` maps).

### C. Manual Alignment Fallback & Data Flywheel
* **Negative Examples:** Selecting "No Valid Grid" records `status = "no_valid_grid"` in the metadata store so gridless maps and title art serve as negative training/evaluation examples.
* **Read-Only Training Manifest API:** Expose a read-only HTTP endpoint on `mavtt` serving verified/corrected map records (`map_id`, `map_group_id`, `blob_sha256`/URL, `width`, `height`, `grid_type`, `dx`, `dy`, `ox`, `oy`, `status`, `split`, `updated_at`), eliminating manual export scripts.

### D. Training, Incremental Distillation & Regression Gating
* **Dataset & Variant Grouping:**
  * Group related map variants (e.g., Dyson grid vs. no-grid, labeled vs. unlabeled, color vs. B&W) under a shared `map_group_id` **before** splitting into `train` and `val` sets to prevent data leakage.
  * Only copy `(dx, dy, ox, oy)` across variants when pixel dimensions and framing match exactly.
* **Large Auto-Cropped Sub-Samples:**
  * Sample substantial interior chunks (`2/3` to `3/4` of map dimensions, or fixed `512×512`–`1024×1024` tiles matching inference tile size) alongside occasional full-map/border crops (`~10–15%`) so frame borders are not mistaken for grid lines.
  * Recompute crop phase offsets via non-negative modulo arithmetic:
    $$\text{ox}_{\text{crop}} = ((\text{ox} - x_0) \bmod \text{dx} + \text{dx}) \bmod \text{dx}$$
    $$\text{oy}_{\text{crop}} = ((\text{oy} - y_0) \bmod \text{dy} + \text{dy}) \bmod \text{dy}$$
    *(Multiply `dx`, `dy`, `ox_crop`, `oy_crop` by resize ratio $r$ if the crop is rescaled to a fixed tensor size.)*
* **Scheduled Batched Distillation + Replay:**
  * Run training/distillation as a **batched scheduled job** (e.g., weekly K8s `CronJob` or self-hosted GPU runner), gated on whether new labels/corrections exist since the last run.
  * Start from the prior student checkpoint, mix in a **random replay slice (20–40%)** of legacy training maps to prevent catastrophic forgetting, and distill from the teacher model.
* **Automated Regression Gate:**
  * Pull held-out validation records (`?split=val`) from the exact same `mavtt` manifest API used by the trainer.
  * Measure pitch error, phase error, `2x`/`0.5x` harmonic error rate, and false-positive rate on `"no_valid_grid"` maps. Only promote/publish the new `.onnx` artifact if held-out metrics hold or improve.

### E. Runtime & Deployment Boundaries
* **Local / Small-Scale (`docker run`):** Auto-estimation is **disabled by default** (`zero estimation`) to keep local resource usage minimal; users align grids in the alignment dialog.
* **Kubernetes (`k8s`):** Keep `mavtt` core decoupled from ML training. When deployed in K8s with GPU/extra compute available, run estimation (in-process via ONNX or as a dedicated estimator pod) and run the trainer as a separate scheduled `CronJob` pod.

### F. Counted Maps as Exact Ground Truth
* **Exact Labels from Counts:** Many published maps state their grid size (columns × rows) and are drawn edge to edge with perfect squares and no margins. Their labels are exact: `dx = width / columns`, `dy = height / rows`, `ox = oy = 0`. Record the label's source (e.g., `counted` vs `aligned`) in the manifest so the trainer can weight sources and build the `val` split from counted maps.
* **Free Augmentation:** Flips, 90° rotations (8 orientations), random sub-crops and rescaling all keep exact labels.
  * Crop at random offsets, not cell boundaries, or the model learns "image edge = grid line".
  * Rescale by random non-integer ratios so pitch isn't biased toward common export sizes (70/100/140 px).
  * Assign `train`/`val` per `map_group_id` **before** cropping; crops of one map are near-duplicates.
  * Skip non-90° rotations unless training for photos of physical maps.
* **Never Mirror a Label:** Composing an augmentation's flip/rotation into the transform yields a mirrored grid (negative determinant; columns run backwards, moves reverse). Instead re-derive each sample's label in its own pixel frame, which a square lattice always allows: positive `dx`, `dy` (swapped after a 90° turn) and phase wrapped into `[0, dx)`, `[0, dy)`. Test it: across random crops and orientations, pitch stays positive, phase stays in range, and known grid points land where the label says.
* **One Line Convention:** The alignment dialog's transforms put grid lines at pixel centers (`+0.5` in `align.ts`); counted labels put them on pixel edges. Convert both to one convention in the manifest.

---

## 3. Rejected Approaches
* **Direct End-to-End Scalar Regression of `(dx, dy, ox, oy)`:** Rejected because small vision backbones struggle to regress exact sub-pixel grid pitch and wrapped modulo phase directly across diverse map resolutions without `2x`/`0.5x` harmonic collapse. Dense heatmap prediction + deterministic 1D projection/autocorrelation solves periodicity accurately and generalizes across image sizes.
* **Real-Time Per-Correction Model Weight Updates:** Rejected because single-sample gradients cause weight jitter, overfitting, and regressions without validation gating. Immediate user corrections apply instantly at the application state layer and are batched into scheduled replay distillation runs.
* **Bundling PyTorch in `mavtt` Runtime or Running Auto-Estimation by Default on `docker run`:** Rejected to keep local deployments lightweight and decoupled from Python ML dependencies.
* **Classical 1D Edge-Energy / Autocorrelation Heuristics on Raw Pixels:** Tested and rejected. Even when constrained to borderless square-cell maps with exact `width / columns` periods (no integer-rounding drift) and multi-harmonic (`2×`/`3×`/`4×`) suppression, 1D luminance-gradient profiles cannot reliably isolate grid frequency on real maps: interior art, textures, furniture, and room-scale edges overwhelm faint/absent grid lines and cause wrong-frequency locks. This confirms the need for the learned `H`/`V`/`J` heatmap stage before running the deterministic 1D solver.

---

## 4. Implementation Latitude
The coding agent has full discretion over:
* **Crate & Directory Layout:** Organizing `grid-solver` as a workspace crate, structuring HTTP routes/DTOs for the read-only manifest API, and organizing the Python `ml/` training/distillation/export package.
* **Model & Loss Specifics:** Selecting exact `timm` student/teacher backbones, Gaussian sigma widths for target `H`/`V`/`J` heatmaps, distillation loss weighting, and `FP16`/`INT8` quantization settings.
* **Solver Internals:** Choosing windowing functions, peak-finding thresholds, multi-tile aggregation (median vs. trimmed mean), and confidence score formulas inside `grid-solver`.
* **Artifact Distribution:** Publishing promoted `.onnx` models to Hugging Face Hub, a GitHub Release, or a shared PVC/S3 bucket consumed by the estimator runtime.

---

## 5. Verify Against Codebase
Before implementing, check the repository to confirm:
1. **Schema (`.proto`):** Inspect existing `MapAsset` and `SceneState` Protobuf definitions to add the 3×3 transform / grid calibration fields (`dx`, `dy`, `ox`, `oy`, matrix elements, `unit_label`, `units_per_cell`, `status`, `map_group_id`, `split`) cleanly.
2. **Async & Blocking Boundaries:** Verify how `spawn_blocking` or persistence worker channels are structured in the Rust server so image decoding, storage reads, and ONNX inference never block the WebSocket broadcast loop.
3. **Frontend Canvas & Grid Overlay (PixiJS):** Check how the map container, camera pan/zoom, and grid overlay are rendered in PixiJS so the stationary reference-grid alignment mode and 3×3 transform projection integrate cleanly.
4. **Deployment Manifests:** Inspect existing `Dockerfile`, `docker-compose.yml`, and Kubernetes manifests to wire the feature flag disabling estimation by default locally and enabling GPU/pod configuration in K8s.

---

## 6. Scratchpad Notes
* **Local Dataset Formats (before/alongside manifest API):**
  * Counted maps (`<name>_<cols>_<rows>.<ext>`, e.g., `crypt_24_18.png`): edge-to-edge maps with `dx = width / cols`, `dy = height / rows`, `ox = 0`, `oy = 0` (pixel-edge convention, normalized on load).
  * Transform sidecar (`<name>.<ext>` + `<name>.yml`): YAML with the 3×3 row-major transform matrix `[dx, 0, ox, 0, dy, oy, 0, 0, 1]` matching `mavtt`'s `Grid.transform` (`+0.5` pixel-center convention).
  * Negative / gridless examples: title art and gridless maps used to calibrate confidence thresholds and measure false-positive rates.
* **Debugging & Intermediate Diagnostics (`--debug-dir`):**
  * Input/crop image with ground-truth grid lines overlaid
  * Target `H`, `V`, `J` Gaussian heatmaps
  * Predicted `H`, `V`, `J` heatmaps from PyTorch / ONNX
  * 1D projection curves, harmonic spectrum (`1x`, `2x`, `0.5x`), and chosen `(dx, dy, ox, oy)` + confidence
  * Final predicted vs. ground-truth grid overlay and error metrics