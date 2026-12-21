# Machine learning

Training, evaluation, and export pipelines for assistive models used by
[mavtt](../).

## Ground rules

- **Always** use [`uv`](https://docs.astral.sh/uv/) for Python environments and
  running scripts (`uv sync`, `uv run ...`)
- **Always** ensure `uv run ruff check`, `uv run ruff format --check`, and
  `uv run pytest` pass
- **Never** couple `backend/` or `frontend/` to Python or training frameworks
- **Never** commit datasets, checkpoints, or binary weights to git
- **Prevent** train/val leakage: assign splits at the source-asset group level
  before generating crops or augmented variants
- **Never** make core choices (e.g. model architecture, training framework, or
  artifact distribution) on your own; propose them and record the outcomes in
  [docs](../docs/AGENTS.md) once agreed
