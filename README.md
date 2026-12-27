# Matt's VTT

A very bare-bones virtual tabletop (VTT) used for dragging tokens around on a
map. It was inspired by the fantastic [Owlbear Rodeo](https://www.owlbear.rodeo/),
and in particular the [original version](https://github.com/owlbear-rodeo/owlbear-rodeo-legacy).
I'd like to maintain that spirit of simplicity, but with my own take on the
implementation.

This project scratches some particular itches:
- Self-hosting. I want the benefits of the modern Owlbear Rodeo in a self-
  hosted Docker image so I can retain ownership of the content I've added.
- Server-side storage. The Owlbear developers indicated that their 2.0 rewrite
  was motivated by the need for server-side storage (as opposed to client) for
  improved persistence.
- Hubris. Why not try?

I've tried Foundry VTT but keep coming back to the simplicity of Owlbear: all
I really want is a map and some tokens. The easier that is, the happier I will
be.

## How it works

Each running server is effectively a **room**. Everybody who connects joins the
same room. Run multiple instances if multiple rooms are required.

In the room you can lay out multiple scenes. A **scene** is a map with some
tokens on it. Drag a token and everybody in the room sees it move in real time.
There is only one active scene at a time.

Each **map** and **token** carries scale and size information, allowing for
distance measurement (e.g. how far a token moves, radius of an effect).

There are no roles. The GM and players all have the same powers, and anybody
can move anything. Sort out who's allowed to touch what the same way you would
at a real table.

Maps, tokens, and scenes are all saved on the server so you can build up a
library over time and reuse it.

See [docs/controls.md](docs/controls.md) for keyboard shortcuts and mouse
controls.

## Running

```sh
docker build -t mavtt .
docker run -p 8080:8080 -v mavtt-data:/data mavtt
```

Then open http://localhost:8080. Scenes, maps and tokens are kept in the
`/data` volume. See [docs/deployment.md](docs/deployment.md) for Kubernetes
setup and environment variables, and [docs/](docs/README.md) for architecture
and metrics.

## Implementation

The backend is written in [Rust](https://rust-lang.org/) because I like it. The
frontend is [Next.js](https://nextjs.org/) because it is modern.

Development requires Docker and Make: `make dev` runs everything at
http://localhost:8080. The frontend reloads as you edit it; the backend
doesn't, so restart with `make down && make dev` after changing it or the
protobuf schema. `make data-clean` deletes the stored room for a fresh start.

## Non-goals

This project is focused solely on the gaming mat experience. As such, it won't
be supporting:
- Character sheets
- Dice rollers
- Persistent accounts (maybe in the future)
- Participant roles (browsers can pick a local `player` or `gm` view on the
  honour system, with no server-enforced permissions)
- Rule automation
- Chat
- Physics, lighting, or other fancy effects (maybe in the future)
