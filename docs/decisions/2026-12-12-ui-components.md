# UI components

Date: 2026-12-12
Status: Accepted

## Context

The name prompt is the first UI beyond the map and a few notices, and the
roadmap holds much more: an asset manager, a token picker, a `/` search, tool
palettes. Widgets like dialogs, menus and command palettes need focus
handling, keyboard navigation and screen-reader support, which are easy to get
wrong by hand.

## Decision

- **[shadcn/ui](https://ui.shadcn.com/)** for UI components, on
  **[Radix](https://www.radix-ui.com/)** primitives with the Nova preset. The
  shadcn CLI copies each component's source into
  [`components/ui/`](../../frontend/components/ui); add only the ones in use
  (`npx shadcn@latest add <name>`).
- **[Tailwind CSS](https://tailwindcss.com/) v4** for styling, which shadcn
  requires. The theme lives in CSS variables in
  [`globals.css`](../../frontend/app/globals.css).
- **Dark theme** always: the `dark` class is set on `<html>`.

## Alternatives considered

- **CSS Modules with native elements** (e.g. `<dialog>`). No dependencies and
  enough for one dialog, but popovers, menus and a command palette would be
  hand-built.
- **Tailwind alone.** Styling without the accessible behaviour.

## Consequences

- The copied components are ours: restyle them freely, but upstream fixes
  only arrive by re-running the CLI and merging by hand.
- Adds Tailwind and PostCSS to the build, plus `radix-ui`, `cn`,
  `class-variance-authority`, `lucide-react` and `tw-animate-css`.
- The Geist font comes from `next/font/google`, which downloads it at build
  time and serves it with the page, so building needs network access but
  browsers never contact Google.
- The map's notices still use inline styles; move them to components as they
  are touched.
