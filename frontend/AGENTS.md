# Frontend

Next.js and TypeScript web app, built as a static export and served by the
backend.

This Next.js version may differ from what you know. Read the
[Next.js docs](https://nextjs.org/docs) before writing code.

## Ground rules

- **Always** build as a static export (`output: 'export'`)
- **Never** use features that need a Next.js server, e.g. API routes,
  middleware, or server actions
- TypeScript runs in `strict` mode, and `npm run typecheck` **must** pass
- **Never** silence type or lint errors without asking
- Follow the [design language](../docs/design-language.md) for UI work
- Changes to the current scene should be undoable
  ([decision](../docs/decisions/2026-12-17-undo.md)): give each new kind its
  reverse and a step in [`undo.ts`](app/room/undo.ts), or say in the handoff
  why it isn't
- **Never** make core choices (e.g. package manager, drawing techniques) on
  your own; propose them and record the outcomes in [docs](../docs/AGENTS.md)
  once agreed
