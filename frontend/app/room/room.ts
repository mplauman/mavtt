import { create, fromBinary, toBinary } from "@bufbuild/protobuf";

import {
  ClientMessageSchema,
  ProtocolVersion,
  type Scene,
  ServerMessageSchema,
  type Snapshot,
} from "../../gen/mavtt/v1/room_pb";

/** See docs/decisions/2026-12-12-websocket-protocol.md. */
export type RoomStatus = "connecting" | "connected" | "reconnecting";

/** Someone in the room. `id` tells apart players with the same name. */
export type Player = { id: string; name: string };

export type RoomEvents = {
  /** The active scene's map id (lowercase hex), or `null` if there is none. */
  onMap(id: string | null): void;
  /** Everyone who has joined, in the order they joined. */
  onPlayers(players: Player[]): void;
  onStatus(status: RoomStatus): void;
  /** The server speaks another protocol version; this page is out of date. */
  onIncompatible(serverVersion: number): void;
};

export type Room = {
  /** Joins the room as `name`, now and after every reconnect. */
  join(name: string): void;
  /** Disconnects for good. */
  stop(): void;
};

const FIRST_DELAY_MS = 500;
const MAX_DELAY_MS = 10_000;

/**
 * How long to wait before reconnect attempt `attempt` (from 0): doubling from
 * half a second up to ten, randomised so clients don't all retry at once.
 */
export function reconnectDelay(attempt: number, random: () => number = Math.random): number {
  const ceiling = Math.min(MAX_DELAY_MS, FIRST_DELAY_MS * 2 ** attempt);
  return ceiling / 2 + (random() * ceiling) / 2;
}

/** The room WebSocket's URL on the page's own origin. */
export function roomUrl(location: Location = window.location): string {
  const scheme = location.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${location.host}/api/ws`;
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

const mapId = (scene: Scene | undefined) => (scene?.map ? toHex(scene.map.id) : null);

const players = (snapshot: Snapshot): Player[] =>
  snapshot.players.map((p) => ({ id: String(p.id), name: p.name }));

/**
 * Connects to the room and keeps reconnecting until stopped. Every connection
 * starts with a snapshot, so nothing missed while disconnected is lost.
 */
export function connectRoom(url: string, events: RoomEvents): Room {
  let socket: WebSocket | null = null;
  // Whether `socket` has said hello in a protocol this page speaks.
  let greeted = false;
  let name: string | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;
  let stopped = false;

  const stop = () => {
    stopped = true;
    clearTimeout(retry);
    socket?.close();
  };

  const sendJoin = () => {
    if (!socket || !greeted || name === null) return;
    const message = create(ClientMessageSchema, { body: { case: "join", value: { name } } });
    socket.send(toBinary(ClientMessageSchema, message));
  };

  const open = () => {
    socket = new WebSocket(url);
    greeted = false;
    socket.binaryType = "arraybuffer";
    socket.onmessage = (event: MessageEvent<ArrayBuffer>) => {
      const message = fromBinary(ServerMessageSchema, new Uint8Array(event.data));
      switch (message.body.case) {
        case "hello":
          if (message.body.value.protocolVersion !== ProtocolVersion.CURRENT) {
            stop();
            events.onIncompatible(message.body.value.protocolVersion);
            return;
          }
          greeted = true;
          sendJoin();
          break;
        case "snapshot":
          attempt = 0;
          events.onStatus("connected");
          events.onMap(mapId(message.body.value.scene));
          events.onPlayers(players(message.body.value));
          break;
        case "sceneChanged":
          events.onMap(mapId(message.body.value.scene));
          break;
      }
    };
    socket.onclose = () => {
      if (stopped) return;
      greeted = false;
      events.onStatus("reconnecting");
      retry = setTimeout(open, reconnectDelay(attempt));
      attempt += 1;
    };
  };

  events.onStatus("connecting");
  open();
  return {
    join: (newName) => {
      name = newName;
      sendJoin();
    },
    stop,
  };
}
