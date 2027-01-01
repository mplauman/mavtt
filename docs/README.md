# Docs

- [Architecture](architecture.md): data model, real-time flow, storage
- [Bug reporting](bug-reporting.md): saving client diagnostics from the UI or DevTools
- [Controls](controls.md): keyboard shortcuts and mouse controls for sessions
- [Deployment](deployment.md): container contract and Kubernetes setup
- [Design language](design-language.md): UI principles, and names for the
  surfaces and their states
- [Metrics](metrics.md): OpenTelemetry instrumentation and `/metrics` reference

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
- [Map rendering](decisions/2026-12-12-map-rendering.md): PixiJS, with the
  camera kept in our own code; maps up to about 4096 px, tiling later
- [Map upload (revised)](decisions/2026-12-12-map-upload-revised.md):
  raw-body `PUT /api/map` that only stores the map, 50 MiB, PNG/JPEG/WebP
  checked by leading bytes; maps served at their SHA-256, cacheable forever
- [WebSocket protocol](decisions/2026-12-12-websocket-protocol.md): protobuf
  in binary frames, hello and snapshot on connect, reconnect with backoff
- [UI components](decisions/2026-12-12-ui-components.md): shadcn/ui on Radix,
  styled with Tailwind v4, dark theme
- [UI layout](decisions/2026-12-13-ui-layout.md): Asset Rail full height on
  the right, Command Stack (Party Pill and Tool Dock) top left
- [Asset library](decisions/2026-12-13-asset-library.md): scenes, maps and
  tokens in one library ([maps](decisions/2026-12-18-maps-as-assets.md)),
  dragged onto the canvas to use; one level of collections, not folders
- [Commands and events](decisions/2026-12-18-commands-and-events.md): each
  room change is a pure step on its state returning the events to send
- [Sequence numbers](decisions/2026-12-18-sequence-numbers.md): every server
  message carries a room-wide `seq`; clients skip changes a snapshot includes
- [Serialization format](decisions/2026-12-13-serialization-format.md):
  binary protobuf everywhere, wire and disk, unless a decision says otherwise
- [Persistence](decisions/2026-12-18-persistence.md): records in redb,
  images as files named by their hash, saved a second after each change,
  versioned with migrations
- [Backend metrics](decisions/2026-12-21-backend-metrics.md): OpenTelemetry SDK
  with Prometheus pull exporter at `/metrics` on port `8080`
- [Cloud hosting and control plane](decisions/2027-01-01-cloud-hosting-and-controlplane.md):
  optional SaaS wrapper in `controlplane/` on Cloud Run, Cloudflare Worker/R2,
  same-region GCS, Neon Postgres, OAuth/invite access, and Stripe flat tiers
