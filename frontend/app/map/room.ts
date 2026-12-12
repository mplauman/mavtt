import { fromBinary } from "@bufbuild/protobuf";

import { ProtocolVersion, type Scene, ServerMessageSchema } from "../../gen/mavtt/v1/room_pb";

/** See docs/decisions/2026-12-12-websocket-protocol.md. */
export type RoomStatus = "connecting" | "connected" | "reconnecting";

export type RoomEvents = {
  /** The active scene's map id (lowercase hex), or `null` if there is none. */
  onMap(id: string | null): void;
  onStatus(status: RoomStatus): void;
  /** The server speaks another protocol version; this page is out of date. */
  onIncompatible(serverVersion: number): void;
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

/**
 * Connects to the room and keeps reconnecting until the returned function is
 * called. Every connection starts with a snapshot, so nothing missed while
 * disconnected is lost.
 */
export function connectRoom(url: string, events: RoomEvents): () => void {
  let socket: WebSocket | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;
  let stopped = false;

  const stop = () => {
    stopped = true;
    clearTimeout(retry);
    socket?.close();
  };

  const open = () => {
    socket = new WebSocket(url);
    socket.binaryType = "arraybuffer";
    socket.onmessage = (event: MessageEvent<ArrayBuffer>) => {
      const message = fromBinary(ServerMessageSchema, new Uint8Array(event.data));
      switch (message.body.case) {
        case "hello":
          if (message.body.value.protocolVersion !== ProtocolVersion.CURRENT) {
            stop();
            events.onIncompatible(message.body.value.protocolVersion);
          }
          break;
        case "snapshot":
          attempt = 0;
          events.onStatus("connected");
          events.onMap(mapId(message.body.value.scene));
          break;
        case "sceneChanged":
          events.onMap(mapId(message.body.value.scene));
          break;
      }
    };
    socket.onclose = () => {
      if (stopped) return;
      events.onStatus("reconnecting");
      retry = setTimeout(open, reconnectDelay(attempt));
      attempt += 1;
    };
  };

  events.onStatus("connecting");
  open();
  return stop;
}
