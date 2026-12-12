import { afterEach, expect, test, vi } from "vitest";

import { MAX_MAP_BYTES, fetchMap, uploadMap } from "./upload";

afterEach(() => {
  vi.unstubAllGlobals();
});

const image = new Blob(["png bytes"], { type: "image/png" });

test("uploadMap sends the image as the body of a PUT", async () => {
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetch);

  expect(await uploadMap(image)).toBe("ok");
  expect(fetch).toHaveBeenCalledWith("/api/map", { method: "PUT", body: image });
});

test.each([
  [413, "too-large"],
  [415, "unsupported"],
  [500, "error"],
])("uploadMap maps status %i to %s", async (status, expected) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status })));
  expect(await uploadMap(image)).toBe(expected);
});

test("uploadMap reports an unreachable backend", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
  expect(await uploadMap(image)).toBe("error");
});

test("uploadMap rejects oversized images without sending them", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const big = { size: MAX_MAP_BYTES + 1 } as Blob;

  expect(await uploadMap(big)).toBe("too-large");
  expect(fetch).not.toHaveBeenCalled();
});

test("fetchMap requests the map by id", async () => {
  const fetch = vi.fn().mockResolvedValue(new Response("png bytes"));
  vi.stubGlobal("fetch", fetch);

  expect(await (await fetchMap("ab12")).text()).toBe("png bytes");
  expect(fetch).toHaveBeenCalledWith("/api/map/ab12", { signal: undefined });
});

test("fetchMap throws when the map is gone", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 404 })));
  await expect(fetchMap("ab12")).rejects.toThrow("HTTP 404");
});
