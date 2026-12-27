import { create, toBinary } from "@bufbuild/protobuf";

import { IDENTITY, type Grid, type Matrix } from "@/app/map/grid";
import type { BorderSummary, MapSummary, SceneSummary, TokenSummary } from "@/app/room/types";
import { BorderUploadedSchema, MapUploadedSchema, TokenUploadedSchema } from "@/gen/mavtt/v1/room_pb";

export const TEST_SQUARES: Matrix = [50, 0, 10, 0, 50, 20, 0, 0, 1];

export function makeGrid(overrides: Partial<Grid> = {}): Grid {
  return {
    transform: [...IDENTITY],
    show: false,
    distance: 5,
    unit: "ft",
    ...overrides,
  };
}

export function makeToken(overrides: Partial<TokenSummary> = {}): TokenSummary {
  const id = overrides.id ?? "1";
  return {
    id,
    name: `Token ${id}`,
    width: 1,
    height: 1,
    variants: [{ id: `v-${id}`, imageId: `img-${id}`, transform: [...IDENTITY] }],
    collections: [],
    ...overrides,
  };
}

export function makeScene(overrides: Partial<SceneSummary> = {}): SceneSummary {
  const id = overrides.id ?? "1";
  return {
    id,
    name: `Scene ${id}`,
    mapId: `map-${id}`,
    collections: [],
    ...overrides,
  };
}

export function makeMap(overrides: Partial<MapSummary> = {}): MapSummary {
  const id = overrides.id ?? "1";
  return {
    id,
    name: `Map ${id}`,
    grid: makeGrid(),
    collections: [],
    ...overrides,
  };
}

export function makeBorder(overrides: Partial<BorderSummary> = {}): BorderSummary {
  const id = overrides.id ?? "1";
  return {
    id,
    name: `Border ${id}`,
    imageId: `border-img-${id}`,
    maskImageId: `border-mask-${id}`,
    transform: [...IDENTITY],
    sourceImageId: `border-src-${id}`,
    sourceTransform: [...IDENTITY],
    maskMode: "flood",
    ...overrides,
  };
}

export function makePng(name = "image.png", contents = "png"): File {
  return new File([contents], name, { type: "image/png" });
}

export function makeFileDropTransfer(files: File[] = []) {
  return { types: ["Files"], files, dropEffect: "none" };
}

export function makeAssetDataTransfer(types: string[], data: Record<string, string> = {}): DataTransfer {
  return { types, getData: (type: string) => data[type] ?? "" } as unknown as DataTransfer;
}

export function mapUploadedResponse(byte: number, hasScene = false): Response {
  const body = toBinary(
    MapUploadedSchema,
    create(MapUploadedSchema, { map: { id: new Uint8Array([byte]) }, hasScene }),
  );
  return new Response(body.slice(), { status: 200 });
}

export function tokenUploadedResponse(byte: number, hasToken = false): Response {
  const body = toBinary(
    TokenUploadedSchema,
    create(TokenUploadedSchema, { imageId: new Uint8Array([byte]), hasToken }),
  );
  return new Response(body.slice(), { status: 200 });
}

export function borderUploadedResponse(byte: number, hasBorder = false): Response {
  const body = toBinary(
    BorderUploadedSchema,
    create(BorderUploadedSchema, { imageId: new Uint8Array([byte]), hasBorder }),
  );
  return new Response(body.slice(), { status: 200 });
}
