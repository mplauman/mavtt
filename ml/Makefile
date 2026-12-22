.DEFAULT_GOAL := pipeline
.PHONY: setup check test debug train pipeline clean dist-clean

setup: ## Sync Python environment with uv
	uv sync

check: setup ## Lint and check formatting
	uv run ruff check && uv run ruff format --check

test: setup ## Run ML unit tests
	uv run pytest

debug: setup ## Render GT overlays and H/V/J debug images
	uv run debug-dataset

train: setup ## Train grid model and export ONNX
	uv run train-grid

pipeline: setup check test ## Sync, lint, test, then train, gate, and promote locally
	uv run run-pipeline --quantize-int8

clean: ## Remove generated outputs and caches (keeps data/ and .venv/)
	rm -rf out .pytest_cache .ruff_cache

dist-clean: clean ## Remove everything generated or imported, including data/ and .venv/
	rm -rf data .venv
