# Docs

- [Architecture](architecture.md): data model, real-time flow, storage
- [Design language](design-language.md): UI principles, and names for the
  surfaces and their states

## Decisions

Foundational choices that shape the whole project. See [`decisions`](decisions/)
for all records, including superseded and narrower feature decisions.

- [Deployment shape](decisions/2026-12-12-deployment-shape-revised.md): one
  Docker image, static Next.js export served by a single-instance Rust backend
  with one persistent volume
- [Backend stack](decisions/2026-12-12-backend-stack.md): axum, frontend
  served from disk, in-process router tests
- [Frontend stack](decisions/2026-12-12-frontend-stack.md): npm, Vitest with
  Testing Library, ESLint
- [Browser testing](decisions/2026-12-13-browser-testing.md): none for now;
  logic kept out of PixiJS and unit tested, UI checked by hand
- [Development environment](decisions/2026-12-12-development-environment.md):
  tools in a container, Caddy as the single dev entry point, Makefile
- [Image build](decisions/2026-12-12-image-build.md): multi-stage Dockerfile,
  distroless runtime, env var config
- [Desktop image drops](decisions/2026-12-12-desktop-image-drops.md): the drop
  target decides; token picker makes a token, anywhere else a new scene
- [Map rendering](decisions/2026-12-12-map-rendering.md): PixiJS, with the
  camera kept in our own code; maps up to about 4096 px, tiling later
- [Map upload (revised)](decisions/2026-12-12-map-upload-revised.md):
  raw-body `PUT /api/map`, 50 MiB, PNG/JPEG/WebP checked by leading bytes;
  maps served at their SHA-256, cacheable forever
- [WebSocket protocol](decisions/2026-12-12-websocket-protocol.md): protobuf
  in binary frames, hello and snapshot on connect, reconnect with backoff
- [UI components](decisions/2026-12-12-ui-components.md): shadcn/ui on Radix,
  styled with Tailwind v4, dark theme
- [Player names](decisions/2026-12-12-player-names.md): asked every visit,
  pre-filled from `localStorage`; duplicates allowed; browser-only for now
- [UI layout](decisions/2026-12-13-ui-layout.md): Asset Rail full height on
  the right, Command Stack (Party Pill and Tool Dock) top left
- [Asset library](decisions/2026-12-13-asset-library.md): tokens and scenes in
  one library, dragged onto the canvas to use; one level of collections, not
  folders
- [Serialization format](decisions/2026-12-13-serialization-format.md):
  binary protobuf everywhere, wire and disk, unless a decision says otherwise
- [Party Pill](decisions/2026-12-13-party-pill.md): names sent in a `Join`
  message, players told apart by connection id; the Pill shows a count
- [Live presence](decisions/2026-12-13-live-presence.md): `PlayerJoined` and
  `PlayerLeft` broadcasts, 1 s leave grace period keyed by `Join.session_id`
- ["Look here" ripple](decisions/2026-12-13-look-here-ripple.md): double-click
  `Ripple` in map/void coordinates, zoom-invariant PixiJS rings, shared style
