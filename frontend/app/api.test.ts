import { expect, test } from "vitest";

import {
  borderImageUrl,
  borderThumbUrl,
  borderUploadUrl,
  mapThumbUrl,
  mapUploadUrl,
  mapUrl,
  roomUrl,
  tokenImageUrl,
  tokenThumbUrl,
  tokenUploadUrl,
} from "./api";

test("image URLs sit under /api", () => {
  expect(mapUploadUrl()).toBe("/api/map");
  expect(mapUrl("ab12")).toBe("/api/map/ab12");
  expect(mapThumbUrl("ab12")).toBe("/api/map/ab12/thumb");
  expect(tokenUploadUrl()).toBe("/api/token");
  expect(tokenImageUrl("cc")).toBe("/api/token/cc");
  expect(tokenThumbUrl("cc")).toBe("/api/token/cc/thumb");
  expect(borderUploadUrl()).toBe("/api/border");
  expect(borderImageUrl("dd")).toBe("/api/border/dd");
  expect(borderThumbUrl("dd")).toBe("/api/border/dd/thumb");
});

test("roomUrl uses wss on https pages", () => {
  expect(roomUrl({ protocol: "https:", host: "vtt.example" } as Location)).toBe(
    "wss://vtt.example/api/ws",
  );
  expect(roomUrl({ protocol: "http:", host: "localhost:8080" } as Location)).toBe(
    "ws://localhost:8080/api/ws",
  );
});
