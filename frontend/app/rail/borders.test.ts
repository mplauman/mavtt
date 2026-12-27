import { toBinary } from "@bufbuild/protobuf";
import { afterEach, describe, expect, test, vi } from "vitest";

import { BorderUploadedSchema } from "../../gen/mavtt/v1/room_pb";
import { type Matrix, apply, multiply } from "../map/grid";
import {
  type PixelData,
  borderWorkLayout,
  computeTrimBounds,
  deriveCircleMask,
  deriveFloodFillMask,
  fetchBorderImage,
  getMruBorderId,
  setMruBorderId,
  tokenBakeLayout,
  trimmedTransform,
  uploadBorder,
} from "./borders";

function makePixels(width: number, height: number, fill?: (x: number, y: number) => [number, number, number, number]): PixelData {
  const data = new Uint8ClampedArray(width * height * 4);
  if (fill) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const [r, g, b, a] = fill(x, y);
        const i = (y * width + x) * 4;
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
        data[i + 3] = a;
      }
    }
  }
  return { width, height, data };
}

const alphaAt = (pixels: PixelData, x: number, y: number) => pixels.data[(y * pixels.width + x) * 4 + 3];

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("uploadBorder & fetchBorderImage", () => {
  test("uploadBorder decodes BorderUploaded protobuf on 200", async () => {
    const id = new Uint8Array(32).fill(0x55);
    const body = toBinary(BorderUploadedSchema, {
      $typeName: "mavtt.v1.BorderUploaded",
      imageId: id,
      hasBorder: true,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(body.slice().buffer, { status: 200 })),
    );

    const result = await uploadBorder(new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }));
    expect(result).toEqual({ ok: true, id, hasBorder: true });
    expect(fetch).toHaveBeenCalledWith("/api/border", expect.objectContaining({ method: "PUT" }));
  });

  test("uploadBorder maps 415 to unsupported", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 415 })),
    );
    const result = await uploadBorder(new Blob([new Uint8Array([1])], { type: "image/gif" }));
    expect(result).toEqual({ ok: false, error: "unsupported" });
  });

  test("fetchBorderImage fetches /api/border/:id and throws on HTTP error", async () => {
    const blob = new Blob([new Uint8Array([9, 8])], { type: "image/png" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(blob, { status: 200 })),
    );
    const fetched = await fetchBorderImage("abcd");
    expect(fetch).toHaveBeenCalledWith("/api/border/abcd", { signal: undefined });
    expect(await fetched.arrayBuffer()).toEqual(await blob.arrayBuffer());

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 404 })),
    );
    await expect(fetchBorderImage("missing")).rejects.toThrow("HTTP 404");
  });
});

describe("MRU border storage", () => {
  test("distinguishes unset, explicit none, and border id", () => {
    expect(getMruBorderId()).toBeUndefined();

    setMruBorderId(null);
    expect(getMruBorderId()).toBeNull();

    setMruBorderId("42");
    expect(getMruBorderId()).toBe("42");
  });

  test("handles missing or throwing localStorage safely", () => {
    vi.stubGlobal("localStorage", undefined);
    expect(getMruBorderId()).toBeUndefined();
    expect(() => setMruBorderId("7")).not.toThrow();

    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    expect(getMruBorderId()).toBeUndefined();
    expect(() => setMruBorderId(null)).not.toThrow();
  });
});

describe("deriveFloodFillMask", () => {
  test("marks interior and 1px inner AA edge without bleeding outer drop shadows", () => {
    // 9x9 image:
    // - outer border (ring 0): alpha 0 (exterior)
    // - outer drop shadow (ring 1): alpha 40 (translucent, not adjacent to interior)
    // - opaque ring (ring 2): alpha 255
    // - inner AA edge (ring 3): alpha 128 (translucent, adjacent to interior)
    // - interior (center 4,4): alpha 0
    const image = makePixels(9, 9, (x, y) => {
      const dist = Math.max(Math.abs(x - 4), Math.abs(y - 4));
      if (dist === 0) return [0, 0, 0, 0];
      if (dist === 1) return [200, 150, 50, 128];
      if (dist === 2) return [200, 150, 50, 255];
      if (dist === 3) return [0, 0, 0, 40];
      return [0, 0, 0, 0];
    });

    const mask = deriveFloodFillMask(image);
    expect(alphaAt(mask, 0, 0)).toBe(0); // exterior
    expect(alphaAt(mask, 1, 1)).toBe(0); // outer drop shadow: never bleeds portrait
    expect(alphaAt(mask, 2, 2)).toBe(255); // opaque ring
    expect(alphaAt(mask, 3, 3)).toBe(255); // 1px inner AA edge: feathered in
    expect(alphaAt(mask, 4, 4)).toBe(255); // interior hole
  });

  test("handles empty dimensions", () => {
    const empty = deriveFloodFillMask({ width: 0, height: 0, data: new Uint8ClampedArray(0) });
    expect(empty.width).toBe(0);
    expect(empty.height).toBe(0);
    expect(empty.data.length).toBe(0);
  });
});

describe("deriveCircleMask", () => {
  test("computes anti-aliased unit circle in footprint space", () => {
    // Map (0..1, 0..1) -> (0..100, 0..100)
    const transform: Matrix = [100, 0, 0, 0, 100, 0, 0, 0, 1];
    const mask = deriveCircleMask(100, 100, transform);

    expect(alphaAt(mask, 50, 50)).toBe(255); // center
    expect(alphaAt(mask, 5, 5)).toBe(0); // corner outside circle
    // Top edge near (50, 0): pixel center at (50.5, 0.5) has distance ~0.495 from (0.5, 0.5)
    expect(alphaAt(mask, 50, 0)).toBeGreaterThan(0);
    expect(alphaAt(mask, 50, 0)).toBeLessThan(255);
  });

  test("returns transparent mask for singular transform", () => {
    const mask = deriveCircleMask(10, 10, [0, 0, 0, 0, 0, 0, 0, 0, 1]);
    expect(alphaAt(mask, 5, 5)).toBe(0);
  });
});

describe("computeTrimBounds", () => {
  test("finds tight bounding box of overlay or mask alpha", () => {
    const overlay = makePixels(10, 10, (x, y) => (x === 2 && y === 3 ? [255, 0, 0, 10] : [0, 0, 0, 0]));
    const mask = makePixels(10, 10, (x, y) => (x === 7 && y === 8 ? [255, 255, 255, 255] : [0, 0, 0, 0]));
    expect(computeTrimBounds(overlay, mask)).toEqual({ x: 2, y: 3, width: 6, height: 6 });
  });

  test("returns null when both overlay and mask are fully transparent", () => {
    const empty = makePixels(5, 5);
    expect(computeTrimBounds(empty, empty)).toBeNull();
  });
});

describe("borderWorkLayout, trimmedTransform & tokenBakeLayout", () => {
  test("borderWorkLayout scales down large images and trimmedTransform shifts by trim", () => {
    const sourceTransform: Matrix = [1000, 0, 500, 0, 1000, 500, 0, 0, 1];
    const layout = borderWorkLayout({ width: 2000, height: 2000 }, sourceTransform, 1000);
    expect(layout.width).toBe(1000);
    expect(layout.height).toBe(1000);
    expect(layout.workTransform).toEqual([500, 0, 250, 0, 500, 250, 0, 0, 1]);

    const finalTransform = trimmedTransform(layout.workTransform, { x: 50, y: 25 });
    expect(finalTransform).toEqual([500, 0, 200, 0, 500, 225, 0, 0, 1]);
  });

  test("tokenBakeLayout maps grid footprint and portrait consistently", () => {
    const borderTransform: Matrix = [200, 0, 20, 0, 200, 30, 0, 0, 1];
    const sourceTransform: Matrix = [100, 0, 50, 0, 100, 60, 0, 0, 1];
    const layout = tokenBakeLayout(2, { width: 240, height: 260 }, borderTransform, sourceTransform, 1024);
    expect(layout).not.toBeNull();
    if (!layout) return;

    expect(layout.width).toBe(240);
    expect(layout.height).toBe(260);
    // Grid (0,0) -> border norm (0,0) -> pixel (20, 30)
    expect(apply(layout.transform, { x: 0, y: 0 })).toEqual({ x: 20, y: 30 });
    // Grid (2,2) -> border norm (1,1) -> pixel (220, 230)
    expect(apply(layout.transform, { x: 2, y: 2 })).toEqual({ x: 220, y: 230 });
    // Composing portraitToOut * sourceTransform must equal layout.transform
    expect(multiply(layout.portraitToOut, sourceTransform)).toEqual(layout.transform);
  });

  test("tokenBakeLayout returns null on invalid inputs", () => {
    expect(tokenBakeLayout(0, { width: 100, height: 100 }, [1, 0, 0, 0, 1, 0, 0, 0, 1], [1, 0, 0, 0, 1, 0, 0, 0, 1])).toBeNull();
    expect(tokenBakeLayout(1, { width: 100, height: 100 }, [1, 0, 0, 0, 1, 0, 0, 0, 1], [0, 0, 0, 0, 0, 0, 0, 0, 1])).toBeNull();
  });
});
