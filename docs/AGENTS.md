# Documentation

Add new top-level documentation and foundational decisions to
[README.md](README.md).

Keep documentation short, and use plain language. Link to code, other docs, and
decisions instead of restating them.

## Decisions

Decisions live in `decisions/`, named `YYYY-MM-DD-short-slug.md` (the date the
decision was made, with a kebab-case slug). Follow the structure of
[2026-12-12-deployment-shape-revised.md](decisions/2026-12-12-deployment-shape-revised.md).

Write a decision record when a choice **constrains future work**, **sets a
cross-cutting convention**, or is **expensive to reverse**, and the *why*
matters later.

Don't rewrite accepted decisions. When a decision is reversed or changes
direction, write a new decision and set the old one's status to
`Superseded by <link>`.

An exception is **refinement**: a minor tweak or clarification to a decision.
Refine only with a human's permission, and only when the decision is recent
and the blast radius is small. Edit the decision in place and change its
status to `Accepted (Refined)`.

## Ground rules

- Describe the system as it is now
- History belongs in decisions and git, not in 'previously...' or 'updated
  to...' notes
- Use git history to track the evolution of refined decisions
