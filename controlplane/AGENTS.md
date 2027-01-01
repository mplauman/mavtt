# Control plane

Review the [README](README.md) for goals and deployment context.
See [the cloud hosting proposal](../roadmap/proposals/cloud-hosting.md) for
design background.

This Next.js version may differ from what you know. Read the
[Next.js docs](https://nextjs.org/docs) before writing code.

## Architecture & contract with `mavtt`

- **Subdomain split:** `app.<domain>` serves `controlplane/`; `<room>.rooms.<domain>`
  is handled by the edge proxy, which validates room access, waits on `/readyz`
  when waking a container, and forwards HTTP + `/api/ws` directly to `mavtt`.
- **Per-room storage:** Each room stores its `room.redb` and assets under its
  own `rooms/<room_id>/` prefix in object storage; `controlplane/` owns
  cleaning up prefixes on room deletion or archival.
- **Minimal interface:** `mavtt` knows nothing about user accounts, billing, or
  other rooms. Coordination happens solely through container env vars and
  `/healthz`, `/readyz`, and `/metrics`.

## Ground rules

- **Always** keep `controlplane/` isolated from core `mavtt`
- **Never** proxy room WebSockets (`/api/ws`) or active gameplay traffic
  through `controlplane/`
- **Never** rely on container-local disk (`tmpfs`) for state; persist all user,
  room, lease, and billing state in the external database or object storage
- TypeScript runs in `strict` mode, and `npm run typecheck`, `npm run lint`,
  and tests **must** pass
- **Never** silence type or lint errors without asking
- **Never** commit secrets, OAuth credentials, or Stripe keys
- Follow the [design language](../docs/design-language.md) for UI work
- **Never** make core choices (e.g. auth provider, database layer)
  on your own; propose them and record the outcomes in
  [docs](../docs/AGENTS.md) once agreed
