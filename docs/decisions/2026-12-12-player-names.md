# Player names

Date: 2026-12-12
Status: Accepted

## Context

Players need a name before features like presence, ripple colours or undo can
say who did what. The table is a group of friends, with no accounts (see the
[non-goals](../../README.md#non-goals)).

## Decision

- **Ask on every visit**, filled in with the name from the last visit
  (kept in `localStorage`), so returning players just confirm it.
- **Reloading is how you change your name.** No separate rename control.
- **Duplicate names are allowed.** Anything that must tell people apart uses
  something other than the name, e.g. a per-connection id.
- **Names stay in the browser for now.** They go to the server when a feature
  needs them.

## Alternatives considered

- **Ask only once, then remember silently.** One less click, but changing
  your name would need its own control.
- **Reject duplicate names.** Needs the server to check, and two friends who
  both pick "Matt" can sort it out themselves.

## Consequences

- A browser with storage disabled asks with an empty field every time.
