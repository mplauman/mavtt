# Party Pill

Date: 2026-12-13
Status: Accepted

## Context

The Party Pill shows who's here, so names have to reach the server
([player names](2026-12-12-player-names.md)). The page connects to the room
as soon as it loads, and the map appears behind the name prompt, so a
connection is usually open before its name is chosen. Names can repeat, and
nothing has been sent from the client to the server yet.

## Decision

- **The name is a message.** Once the name is chosen, the client sends a
  `Join` with it in a `ClientMessage`, the first message clients send. It
  sends it again on every new connection, since a reconnect starts fresh.
- **The server checks the name** as the prompt does: trimmed, not blank, at
  most 32 characters. It ignores a `Join` that fails.
- **The server tells players apart by a per-connection id.** The `Snapshot`
  lists the players who have joined, each with an id and name. A connection
  still at the name prompt isn't listed. A closed connection is removed.
- **A `Join` is answered with a fresh `Snapshot`**, so the new player sees
  themselves in the list.
- **The collapsed Party Pill shows a summary of who's here**, like an icon in
  a system tray. For now that summary is a count. It is one element at the
  top of the Command Stack, and it may summarise more about the players later.

## Alternatives considered

- **The name as a query parameter on `/api/ws`.** The first snapshot would
  include the player, but the socket couldn't open until the prompt closed, so
  the map would wait behind it.
- **An icon without a count.** Plainer, but you'd have to open the flyout to
  see how many are here.

## Consequences

- Old clients never send `Join`, and old servers ignore it, so this needs no
  new `PROTOCOL_VERSION_CURRENT`.
- Until join and leave messages are broadcast, the list and count show who
  was there when the page loaded, plus yourself.
