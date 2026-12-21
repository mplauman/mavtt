# Roadmap

Documents where this project is going. See [docs](../docs/README.md) for its
current state, and [AGENTS.md](AGENTS.md) for how to maintain this roadmap.

## Milestones

A triaged list of planned and recently finished features, listed in the order
they will be shipped. Each entry states its outcome, the involved work, and the
decisions it needs before the work starts.

- [x] **ML deterministic grid solver**
  - Outcome: a deterministic solver prototype predicts `(dx, dy, ox, oy)` and
    a confidence score from `H`/`V`/`J` heatmaps, avoiding `2x`/`0.5x`
    harmonic errors and rejecting gridless negatives, with 1D diagnostic plots
  - Work: 1D projection, autocorrelation/harmonic guardrails, phase
    maximization, confidence scoring, synthetic noisy/occluded/cross-hatched
    and negative benchmarks, and 1D diagnostic plots
  - Decisions: harmonic guardrail and confidence threshold criteria, and
    alignment with the future Rust `grid-solver` port
- [x] **ML grid model training and ONNX export**
  - Outcome: a trained `timm`-backed student model predicts `H`/`V`/`J`
    heatmaps and exports to ONNX with verified PyTorch/ONNX parity and
    end-to-end debug dumps
  - Work: `timm` backbone and lightweight decoder, training loop, validation
    metrics (pitch error, phase error, harmonic error rate, negative FP rate),
    ONNX export, PyTorch/ONNX parity test, and end-to-end debug dump
  - Decisions: student backbone/decoder architecture, loss formulation, and
    target validation thresholds
- [x] **ML regression gate and model publishing**
  - Outcome: candidate `.onnx` models pass a held-out regression gate against
    the baseline before local promotion under `/models/<contract>/<YYYYMMDD>/`
    (with `eval_metrics.json` and `model_card.md`) and consumption by `backend/`
  - Work: held-out regression gate, teacher-student distillation and replay
    slice (compatible with a future `mavtt` manifest API), optional `INT8`
    quantization, `tract-onnx` + `solve_hvj` in `backend/`, and correction
    tracking (`estimated_transform`, `grid_edited`)
  - Decisions: [grid estimation](../docs/decisions/2026-12-21-grid-estimation.md)

## Inbox

An untriaged, free-form list of incoming requests that serve as input to the
list of milestones. These can be badly formatted, poorly thought through, or
simple placeholders. Fuller designs live in [proposals](proposals/).

- Maybe in the future: sign in with web credentials (Google, etc.). Probably
  never; it's just friends for now, and likely a lot of backend work (OAuth,
  sessions)
- Pull / focus: move other players' view to a spot on the map, for players who
  lose track of where things are. Like the "look here" ripple, but it moves
  the map instead of just marking a spot
- Finding things in the Asset Rail: search, type filters, collections (e.g.
  'beasts', 'dragons')
  ([decision](../docs/decisions/2026-12-13-asset-library.md))
  - Images dropped onto a collection open the sizing dialog for new tokens,
    with the hovered or open collection already picked
- A pop-out asset manager for upkeep the Asset Rail shouldn't carry: bulk
  editing, detailed variant and metadata editing, cleanup. The rail only
  needs entry points into it
- A scene's own grid, overriding its map's, for scenes that share a map
- GM view: a local mode for the GM's tools and view of the screen (e.g. see
  hidden tokens faded, edit fog), not a permission. No password or server-side
  role; anyone can switch to it. Enables invisible tokens and maybe fog of war
  - Hidden on screen only: hidden tokens and fog are scene data sent to
    everyone, and player view just doesn't draw them
  - Keep that in mind when designing tokens and persistence: `hidden` and fog
    belong to the scene, GM/player view is local state like the camera
  - Would soften the "Participant roles" non-goal; reword it when this lands
- Auto-alignment flywheel follow-ups:
  - Read-only training manifest HTTP API on `backend/` exporting stored maps
    (`grid`, `estimated_transform`, `grid_edited`, image hash) for `ml/`
  - `no_valid_grid` status in the alignment dialog and `StoredMap` for
    gridless negative examples, plus reconciling the `+0.5` line-center
    convention between `align.ts` and `ml/`
  - Automated scheduled retraining (`CronJob`), optional external model
    publishing, and non-axis-aligned / homography escalation for photographed
    physical maps
