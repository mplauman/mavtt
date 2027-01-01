# Control plane

Full-stack Next.js and TypeScript web app for hosted [mavtt](../) accounts,
room provisioning and lifecycle, billing, and room cleanup.

This Next.js version may differ from what you know. Read the
[Next.js docs](https://nextjs.org/docs) before writing code.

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
