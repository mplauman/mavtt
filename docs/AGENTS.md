# Documentation

Add new documentation to the index in [README.md](README.md).

Keep documentation short, and use plain language. Link to code, other docs, and
decisions instead of restating them.

## Decisions

Decisions live in `decisions/`, named `YYYY-MM-DD-short-slug.md` (the date the
decision was made, with a kebab-case slug). Follow the structure of
[2026-12-12-deployment-shape-revised.md](decisions/2026-12-12-deployment-shape-revised.md).

Don't rewrite accepted decisions. Instead, write a new decision and set the
old one's status to `Superseded by <link>`.

## Ground rules

- Describe the system as it is now
- History belongs in decisions and git, not in 'previously...' or 'updated
  to...' notes
