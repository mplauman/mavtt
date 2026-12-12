# Roadmap

Documents where this project is going. See [docs](docs/README.md) for its
current state.

## Instructions

- Mark finished [milestones](#milestones) done (`[x]`) and keep the three most
  recent as examples; delete older ones
- **Never** triage the [inbox](#inbox) unless asked
  - Work with a human during this step to be sure the goals are clear
  - Keep milestones as small, demonstrable improvements
  - Remove inbox items that have been integrated into milestones

## Inbox

An untriaged, free-form list of incoming requests that serve as input to the
list of milestones. These can be badly formatted, poorly thought through, or
simple placeholders.

- Pick a name when you sign in
- Able to upload maps and token images.
- Choose scenes from a list, making one of them 'active'
- Rulers to be able to measure distances
- Drag-and-drop tokens around on the map
- Pan and zoom the current scene around
- Size tracked with tokens (for measurements)
- Scale (rows/columns) for maps along with a unit-per-square

## Milestones

A triaged list of planned and recently finished features, listed in the order
they will be shipped. Each entry states its outcome, the involved work, and the
decisions it needs before the work starts.

- [x] **Hello world**
  - Outcome: a page served by the backend shows a greeting fetched from the
    API, both in development and from the production image
  - Work: backend serves `/api/hello` and the static export; frontend page
    fetches and shows the greeting; dev container with Caddy; Makefile;
    production image
  - Decisions: [backend stack](docs/decisions/2026-12-12-backend-stack.md),
    [frontend stack](docs/decisions/2026-12-12-frontend-stack.md),
    [development environment](docs/decisions/2026-12-12-development-environment.md),
    [image build](docs/decisions/2026-12-12-image-build.md)
