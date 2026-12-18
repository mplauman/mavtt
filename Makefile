# Commands run inside the dev container; the host needs only Docker and Make.

export DEV_UID := $(shell id -u)
export DEV_GID := $(shell id -g)
# Build and run natively; some Docker setups default to emulated amd64.
export DOCKER_DEFAULT_PLATFORM ?= linux/$(shell uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/')

RUN := docker compose run --rm --no-deps tools sh -c

.PHONY: dev down check test image shell ui deps data-clean clean

dev: ## Run at http://localhost:8080, reloading the frontend on edits
	docker compose up --build

down: ## Stop the dev environment
	docker compose down

data-clean: ## Delete the dev environment's stored room and images
	docker compose rm --stop --force backend
	docker volume rm --force mavtt-dev-data

clean: ## Delete everything built or stored: data, caches, build output
	docker compose down --volumes --remove-orphans
	rm -rf frontend/out frontend/gen

check: deps ## Format, lint, type-check and build
	$(RUN) 'cd backend && cargo fmt --check && cargo clippy --all-targets -- -D warnings'
	$(RUN) 'cd frontend && npm run typecheck && npm run lint && npm run build'

test: deps ## Run all tests
	$(RUN) 'cd backend && cargo test'
	$(RUN) 'cd frontend && npm test'

image: ## Build the production image as mavtt
	docker build -t mavtt .

shell: ## Open a shell in the dev container
	docker compose run --rm --no-deps tools bash

ui: deps ## Add shadcn/ui components, e.g. make ui add=popover
	$(RUN) 'cd frontend && npx shadcn@latest add $(add)'

deps:
	docker compose build tools
	$(RUN) 'cd frontend && { test package-lock.json -ot node_modules/.package-lock.json || npm ci; }'
