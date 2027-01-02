import { type MessageInitShape, create, fromBinary, toBinary } from "@bufbuild/protobuf";

import {
  ClientMessageSchema,
  ProtocolVersion,
  type ServerMessage,
  ServerMessageSchema,
} from "../../gen/mavtt/v1/room_pb";
import type { RoomStatus } from "./types";

const FIRST_DELAY_MS = 500;
const MAX_DELAY_MS = 10_000;
export const KEEPALIVE_INTERVAL_MS = 60_000;
export const ACTIVITY_WINDOW_MS = 5 * 60_000;
export const IDLE_CLOSE_CODE = 4000;

const ACTIVITY_EVENTS = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"] as const;

export function reconnectDelay(attempt: number, random: () => number = Math.random): number {
  const ceiling = Math.min(MAX_DELAY_MS, FIRST_DELAY_MS * 2 ** attempt);
  return ceiling / 2 + (random() * ceiling) / 2;
}

export type ClientMessageInit = MessageInitShape<typeof ClientMessageSchema>;

export type TransportHandlers = {
  onGreeted(): void;
  onMessage(message: ServerMessage): void;
  onStatus(status: RoomStatus): void;
  onIncompatible(serverVersion: number): void;
};

export type RoomTransport = {
  send(message: ClientMessageInit): void;
  stop(): void;
};

export function createTransport(url: string, handlers: TransportHandlers): RoomTransport {
  let socket: WebSocket | null = null;
  let greeted = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let keepalive: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;
  let stopped = false;
  let lastSeq = BigInt(0);
  let lastActivity = Date.now();

  const markActive = () => {
    lastActivity = Date.now();
  };

  if (typeof window !== "undefined") {
    for (const eventName of ACTIVITY_EVENTS) {
      window.addEventListener(eventName, markActive, { capture: true, passive: true });
    }
  }

  const stop = () => {
    stopped = true;
    clearTimeout(retry);
    clearTimeout(keepalive);
    if (typeof window !== "undefined") {
      for (const eventName of ACTIVITY_EVENTS) {
        window.removeEventListener(eventName, markActive, { capture: true });
      }
    }
    socket?.close();
  };

  const send = (message: ClientMessageInit) => {
    if (!socket || !greeted) return;
    socket.send(toBinary(ClientMessageSchema, create(ClientMessageSchema, message)));
  };

  const scheduleKeepalive = () => {
    clearTimeout(keepalive);
    if (stopped) return;
    keepalive = setTimeout(() => {
      if (stopped || !socket || !greeted) return;
      const visible = typeof document === "undefined" || document.visibilityState === "visible";
      if (visible && Date.now() - lastActivity <= ACTIVITY_WINDOW_MS) {
        send({ body: { case: "keepalive", value: {} } });
      }
      scheduleKeepalive();
    }, KEEPALIVE_INTERVAL_MS);
  };

  const open = () => {
    socket = new WebSocket(url);
    greeted = false;
    socket.binaryType = "arraybuffer";
    socket.onmessage = (event: MessageEvent<ArrayBuffer>) => {
      const message = fromBinary(ServerMessageSchema, new Uint8Array(event.data));
      if (message.body.case === "snapshot") {
        lastSeq = message.seq;
      } else if (message.seq !== BigInt(0)) {
        if (message.seq <= lastSeq) return;
        lastSeq = message.seq;
      }
      if (message.body.case === "hello") {
        if (message.body.value.protocolVersion !== ProtocolVersion.CURRENT) {
          stop();
          handlers.onIncompatible(message.body.value.protocolVersion);
          return;
        }
        greeted = true;
        scheduleKeepalive();
        handlers.onGreeted();
        return;
      }
      if (message.body.case === "snapshot") {
        attempt = 0;
      }
      handlers.onMessage(message);
    };
    socket.onclose = (event?: { code?: number }) => {
      if (stopped) return;
      greeted = false;
      clearTimeout(keepalive);
      if (event?.code === IDLE_CLOSE_CODE) {
        stop();
        handlers.onStatus("idle");
        return;
      }
      handlers.onStatus("reconnecting");
      retry = setTimeout(open, reconnectDelay(attempt));
      attempt += 1;
    };
  };

  handlers.onStatus("connecting");
  open();

  return { send, stop };
}
