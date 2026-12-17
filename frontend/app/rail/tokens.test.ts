import { create, toBinary } from "@bufbuild/protobuf";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { TokenUploadedSchema } from "../../gen/mavtt/v1/room_pb";
import { MAX_TOKEN_BYTES, uploadToken, uploadTokens } from "./tokens";

const uploaded = (byte: number, hasToken = false) =>
  new Response(
    toBinary(TokenUploadedSchema, create(TokenUploadedSchema, { imageId: new Uint8Array([byte]), hasToken })).slice(),
    { status: 200 },
  );

const png = (name: string) => new File(["png"], name, { type: "image/png" });

let fetch: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test("uploadToken PUTs the image and returns its id", async () => {
  fetch.mockResolvedValue(uploaded(7, true));
  const image = png("goblin.png");

  expect(await uploadToken(image)).toEqual({ ok: true, id: new Uint8Array([7]), hasToken: true });
  expect(fetch).toHaveBeenCalledWith("/api/token", { method: "PUT", body: image });
});

test("uploadToken rejects images over the token limit without sending them", async () => {
  expect(await uploadToken({ size: MAX_TOKEN_BYTES + 1 } as Blob)).toEqual({ ok: false, error: "too-large" });
  expect(fetch).not.toHaveBeenCalled();
});

test("uploadTokens returns the new images, skipping other files and images with tokens", async () => {
  fetch.mockResolvedValueOnce(uploaded(1)).mockResolvedValueOnce(uploaded(2, true)).mockResolvedValueOnce(uploaded(3));
  const goblin = png("Goblin.png");
  const owlbear = png("Owlbear.webp");

  const files = [goblin, new File(["x"], "notes.txt", { type: "text/plain" }), png("old.png"), owlbear];
  expect(await uploadTokens(files)).toEqual({
    ok: true,
    fresh: [
      { image: goblin, id: new Uint8Array([1]) },
      { image: owlbear, id: new Uint8Array([3]) },
    ],
  });
});

test("uploadTokens stops at the first failure", async () => {
  fetch.mockResolvedValueOnce(uploaded(1)).mockResolvedValueOnce(new Response(null, { status: 415 }));

  expect(await uploadTokens([png("a.png"), png("b.png"), png("c.png")])).toEqual({ ok: false, error: "unsupported" });
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("uploadTokens explains a drop with no images", async () => {
  expect(await uploadTokens([new File(["x"], "a.gif", { type: "image/gif" })])).toEqual({
    ok: false,
    error: "unsupported",
  });
  expect(fetch).not.toHaveBeenCalled();
});
