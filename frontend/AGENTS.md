# Frontend

Next.js and TypeScript web app, built as a static export and served by the
backend.

Nothing has been implemented yet.

## Ground rules

- **Always** build as a static export (`output: 'export'`)
- **Never** use features that need a Next.js server, e.g. API routes,
  middleware, or server actions
- TypeScript runs in `strict` mode, and `tsc --noEmit` **must** pass
- **Never** silence type or lint errors without asking
- **Never** make core choices (e.g. package manager, drawing techniques) on
  your own; propose them and record the outcomes in [docs](../docs/AGENTS.md)
  once agreed
