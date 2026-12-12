# Frontend stack

Date: 2026-12-12
Status: Accepted

## Context

The frontend is a Next.js static export (see
[deployment shape](2026-12-12-deployment-shape.md)). It needs a package
manager, a test runner and a linter.

## Decision

- **npm** as the package manager.
- **[Vitest](https://vitest.dev/) with
  [Testing Library](https://testing-library.com/)** for component tests, run in
  jsdom.
- **ESLint with the Next.js config** for linting.

## Alternatives considered

- **pnpm.** Stricter dependency handling, but it needs corepack or a separate
  install. npm ships with Node.
- **Jest.** Needs more configuration for TypeScript and ESM than Vitest does.

## Consequences

- End-to-end browser tests are not covered yet. Playwright is the likely
  choice when they are needed, and will get its own decision.
