# Commands and events

Date: 2026-12-18
Status: Accepted

## Context

Each change to the [room](../../backend/src/room.rs) checked its input,
changed the state and broadcast the result in one method. The checks could
only be tested through a WebSocket, and the rules were tied to how changes
are sent.

## Decision

- **A change is a pure step on the room's state.** It takes the command's
  input, checks it, changes the state and returns the events to send, each to
  everyone or to everyone but the sender. It does no I/O.
- **The room sends what the step returns.** It runs the step and sends its
  events while still holding the state's lock, so everyone sees changes in
  the order they were made.
- **Steps are unit tested** next to them; the WebSocket tests still cover the
  whole path.

## Alternatives considered

- **A `Command` enum applied by one function.** Closer to a log or an actor,
  but it adds a type for every client message without a use for it yet.

## Consequences

- The same steps can later run in a room actor, be replayed from a log, or
  sit behind another transport.
- New changes to the room are written as a step and a one-line method that
  applies it.
