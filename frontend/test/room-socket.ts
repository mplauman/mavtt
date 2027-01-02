import { type MessageInitShape, create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { type Mock, vi } from "vitest";

import type { RoomEvents } from "@/app/room/types";
import {
  ClientMessageSchema,
  type Grid as ProtoGrid,
  type ServerMessage,
  ServerMessageSchema,
} from "@/gen/mavtt/v1/room_pb";

export type ServerMessageBody = MessageInitShape<typeof ServerMessageSchema>["body"];

export function serverMessage(body: ServerMessageBody, seq = BigInt(0)): ServerMessage {
  return create(ServerMessageSchema, { body, seq });
}

export function makeRoomEvents(): { [K in keyof RoomEvents]-?: Mock<NonNullable<RoomEvents[K]>> } {
  return {
    onMap: vi.fn<RoomEvents["onMap"]>(),
    onGrid: vi.fn<RoomEvents["onGrid"]>(),
    onScenes: vi.fn<RoomEvents["onScenes"]>(),
    onMaps: vi.fn<RoomEvents["onMaps"]>(),
    onTokens: vi.fn<RoomEvents["onTokens"]>(),
    onBorders: vi.fn<NonNullable<RoomEvents["onBorders"]>>(),
    onPlaced: vi.fn<RoomEvents["onPlaced"]>(),
    onFog: vi.fn<RoomEvents["onFog"]>(),
    onPlayers: vi.fn<RoomEvents["onPlayers"]>(),
    onHistory: vi.fn<RoomEvents["onHistory"]>(),
    onRipple: vi.fn<RoomEvents["onRipple"]>(),
    onPull: vi.fn<RoomEvents["onPull"]>(),
    onStatus: vi.fn<RoomEvents["onStatus"]>(),
    onIncompatible: vi.fn<RoomEvents["onIncompatible"]>(),
  };
}

export class FakeSocket {
  static all: FakeSocket[] = [];
  binaryType = "blob";
  onmessage: ((event: { data: ArrayBuffer }) => void) | null = null;
  onclose: ((event?: { code?: number; reason?: string }) => void) | null = null;
  closed = false;
  keepalives = 0;
  joins: string[] = [];
  sessions: Uint8Array[] = [];
  ripples: { x: number; y: number }[] = [];
  pulls: { x: number; y: number; scale: number; targetPlayerId?: bigint }[] = [];
  grids: { mapId: Uint8Array; sceneId?: bigint; grid?: ProtoGrid }[] = [];
  scenes: { mapId: Uint8Array; grid?: ProtoGrid; current: boolean; name: string }[] = [];
  shown: bigint[] = [];
  placements: { sceneId: bigint; tokenId: bigint; variantId: bigint; x: number; y: number; restoreId: bigint }[] = [];
  requests: bigint[] = [];
  removals: { sceneId: bigint; placedId: bigint }[] = [];
  moves: { sceneId: bigint; placedId: bigint; x: number; y: number }[] = [];
  batches: number[] = [];
  tokens: {
    imageId: Uint8Array;
    name: string;
    width: number;
    height: number;
    transform: number[];
    collections: string[];
    sourceImageId?: Uint8Array;
    sourceTransform?: number[];
    borderId?: bigint;
    framingEdited?: boolean;
  }[] = [];
  library: unknown[] = [];

  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }

  static reset() {
    FakeSocket.all = [];
  }

  static latest(): FakeSocket {
    return FakeSocket.all[FakeSocket.all.length - 1];
  }

  close() {
    this.closed = true;
  }

  send(bytes: Uint8Array) {
    const message = fromBinary(ClientMessageSchema, bytes);
    if (message.body.case === "join") {
      this.joins.push(message.body.value.name);
      this.sessions.push(message.body.value.sessionId);
    } else if (message.body.case === "ripple") {
      this.ripples.push({ x: message.body.value.x, y: message.body.value.y });
    } else if (message.body.case === "pull") {
      const { x, y, scale, targetPlayerId } = message.body.value;
      this.pulls.push({ x, y, scale, ...(targetPlayerId !== undefined ? { targetPlayerId } : {}) });
    } else if (message.body.case === "setGrid") {
      const { mapId, sceneId, grid } = message.body.value;
      this.grids.push({ mapId, ...(sceneId !== undefined ? { sceneId } : {}), grid });
    } else if (message.body.case === "createScene") {
      const { mapId, grid, current, name } = message.body.value;
      this.scenes.push({ mapId, grid, current, name });
    } else if (message.body.case === "placeToken") {
      const { sceneId, tokenId, variantId, x, y, restoreId, requestId } = message.body.value;
      this.placements.push({ sceneId, tokenId, variantId, x, y, restoreId });
      this.requests.push(requestId);
    } else if (message.body.case === "removeToken") {
      const { sceneId, placedId } = message.body.value;
      this.removals.push({ sceneId, placedId });
    } else if (message.body.case === "moveTokens") {
      const { sceneId, moves } = message.body.value;
      this.batches.push(moves.length);
      for (const { placedId, x, y } of moves) this.moves.push({ sceneId, placedId, x, y });
    } else if (message.body.case === "createToken") {
      const {
        imageId,
        name,
        width,
        height,
        transform,
        collections,
        sourceImageId,
        sourceTransform,
        borderId,
        framingEdited,
      } = message.body.value;
      this.tokens.push({
        imageId,
        name,
        width,
        height,
        transform,
        collections,
        ...(sourceImageId.length > 0 ? { sourceImageId, framingEdited } : {}),
        ...(sourceTransform.length > 0 ? { sourceTransform } : {}),
        ...(borderId !== BigInt(0) ? { borderId } : {}),
      });
    } else if (
      message.body.case === "sizeToken" ||
      message.body.case === "renameToken" ||
      message.body.case === "setTokenCollections" ||
      message.body.case === "setSceneCollections" ||
      message.body.case === "setMapCollections" ||
      message.body.case === "addVariants" ||
      message.body.case === "removeVariant" ||
      message.body.case === "deleteToken" ||
      message.body.case === "createBorder" ||
      message.body.case === "updateBorder" ||
      message.body.case === "deleteBorder" ||
      message.body.case === "deleteScene" ||
      message.body.case === "deleteMap" ||
      message.body.case === "setTokensHidden" ||
      message.body.case === "addFogStroke" ||
      message.body.case === "removeFogStroke" ||
      message.body.case === "resetFog"
    ) {
      const value: Record<string, unknown> = { ...message.body.value };
      delete value.$typeName;
      this.library.push({ case: message.body.case, ...value });
    } else if (message.body.case === "setCurrentScene") {
      this.shown.push(message.body.value.sceneId);
    } else if (message.body.case === "keepalive") {
      this.keepalives += 1;
    }
  }

  receive(body: ServerMessageBody, seq = BigInt(0)) {
    const bytes = toBinary(ServerMessageSchema, serverMessage(body, seq));
    this.onmessage?.({ data: bytes.slice().buffer });
  }

  drop(code = 1006, reason = "") {
    this.onclose?.({ code, reason });
  }

  closeIdle() {
    this.drop(4000, "idle");
  }
}
