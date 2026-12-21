# Roadmap

Documents where this project is going. See [docs](../docs/README.md) for its
current state, and [AGENTS.md](AGENTS.md) for how to maintain this roadmap.

## Milestones

A triaged list of planned and recently finished features, listed in the order
they will be shipped. Each entry states its outcome, the involved work, and the
decisions it needs before the work starts.

- [x] **Token variants**
  - Outcome: a token holds one or more images. Dropping images onto a token
    in the Asset Rail adds them as variants, and dragging the token onto the
    map places a random one. Variants can be removed
  - Work: a token's single image becomes a list of variants, and each
    placement names its variant; the drop target, the sizing dialog taking
    several images, and a way to see and remove a token's variants
  - Decisions: variants are alternate art for variety, not states, and
    share the token's size and details
    ([asset library](../docs/decisions/2026-12-13-asset-library.md)). Each
    has its own fit: images dropped on a token open the sizing dialog with
    its size fixed, all at once for several images. Removing a variant asks
    first and removes its placements, as deleting a token does; swapping in
    another variant instead can come later
- [x] **Persistence**
  - Outcome: scenes, maps and tokens survive a restart. `make data-clean`
    deletes the data; `make clean` deletes everything built or stored, as
    the make convention goes
  - Work: storing room state and images on the volume and loading them at
    startup; versioned data with a migration path; the make targets
  - Decisions: none open. Records go in redb and images in files named by
    their hash ([persistence](../docs/decisions/2026-12-18-persistence.md)).
    Maps outlive their scenes: deleting a scene keeps its map image, for new
    scenes or as training data, which replaces part of
    [asset editing](../docs/decisions/2026-12-18-asset-editing.md)
- [x] **Maps in the Asset Rail**
  - Outcome: the Asset Rail lists maps beside scenes and tokens, under
    collapsible Scenes, Maps and Tokens headings (only Tokens open at first).
    Dragging a map onto the canvas makes a new scene with it. Maps can be
    realigned and deleted
  - Work: maps with names in the snapshot and their own messages; every
    `CreateScene` making a new scene; `DeleteMap`; a migration naming stored
    maps; the headings, remembered per browser
  - Decisions: none open. Maps are named after their files, and every scene
    made is a new one, even from a dropped image whose map has scenes
    ([maps as assets](../docs/decisions/2026-12-18-maps-as-assets.md)).
    Deleting a map deletes its scenes
- [ ] **ML dataset loader and visual debugger**
  - Outcome: counted maps (imported with `<name>.yml` sidecars), transform
    sidecars (`<name>.yml`), and gridless negatives load into one canonical
    line-center convention with leak-free `train`/`val` splits,
    invariance-tested augmentations, and diagnostic dumps (input, GT overlay,
    target `H`/`V`/`J` heatmaps)
  - Work: `ml/` project setup (`uv`), dataset parsers, `map_group_id`-grouped
    splitting before crop/variant generation, dihedral/crop/rescale
    augmentations with invariance tests, and `--debug-dir` visual dumps
  - Decisions: canonical line-center coordinate convention (reconciling
    pixel-edge counted maps and `+0.5` pixel-center transforms), `ml/` package
    structure and dependencies
- [ ] **ML deterministic grid solver**
  - Outcome: a deterministic solver prototype predicts `(dx, dy, ox, oy)` and
    a confidence score from `H`/`V`/`J` heatmaps, avoiding `2x`/`0.5x`
    harmonic errors and rejecting gridless negatives, with 1D diagnostic plots
  - Work: 1D projection, autocorrelation/harmonic guardrails, phase
    maximization, confidence scoring, synthetic noisy/occluded/cross-hatched
    and negative benchmarks, and 1D diagnostic plots
  - Decisions: harmonic guardrail and confidence threshold criteria, and
    alignment with the future Rust `grid-solver` port
- [ ] **ML grid model training and ONNX export**
  - Outcome: a trained `timm`-backed student model predicts `H`/`V`/`J`
    heatmaps and exports to ONNX with verified PyTorch/ONNX parity and
    end-to-end debug dumps
  - Work: `timm` backbone and lightweight decoder, training loop, validation
    metrics (pitch error, phase error, harmonic error rate, negative FP rate),
    ONNX export, PyTorch/ONNX parity test, and end-to-end debug dump
  - Decisions: student backbone/decoder architecture, loss formulation, and
    target validation thresholds
- [ ] **ML regression gate and model publishing**
  - Outcome: candidate `.onnx` models pass a held-out regression gate against
    the baseline before publishing weights, model cards, and eval metrics to
    Hugging Face Hub
  - Work: held-out regression gate, teacher-student distillation and replay
    slice (compatible with a future `mavtt` manifest API), optional
    `FP16`/`INT8` quantization, and Hugging Face Hub upload + model card
  - Decisions: regression gate thresholds, replay manifest format,
    quantization trade-offs, and Hugging Face repo/release policy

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
