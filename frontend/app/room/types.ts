import type { Camera, Point } from "../map/camera";
import type { FogPoint, FogState } from "../map/fog";
import type { Grid, Matrix } from "../map/grid";

export type RoomStatus = "connecting" | "connected" | "reconnecting" | "idle";

export type Player = { id: string; name: string };

export type SceneSummary = {
  id: string;
  name: string;
  mapId: string;
  gridOverride?: boolean;
  collections: string[];
  placedCount?: number;
};

export type MapSummary = { id: string; name: string; grid: Grid; collections: string[] };

export type BorderMaskMode = "flood" | "circle";

export type BorderSummary = {
  id: string;
  name: string;
  imageId: string;
  maskImageId: string;
  transform: Matrix;
  sourceImageId: string;
  sourceTransform: Matrix;
  maskMode: BorderMaskMode;
};

export type NewBorder = {
  name: string;
  imageId: Uint8Array;
  maskImageId: Uint8Array;
  transform: Matrix;
  sourceImageId: Uint8Array;
  sourceTransform: Matrix;
  maskMode: BorderMaskMode;
};

export type UpdateBorder = {
  borderId: string;
  name: string;
  imageId: Uint8Array;
  maskImageId: Uint8Array;
  transform: Matrix;
  sourceTransform: Matrix;
  maskMode: BorderMaskMode;
};

export type VariantSummary = {
  id: string;
  imageId: string;
  transform: Matrix;
  sourceImageId?: string;
  sourceTransform?: Matrix;
  borderId?: string;
  framingEdited?: boolean;
};

export type TokenSummary = {
  id: string;
  name: string;
  width: number;
  height: number;
  variants: VariantSummary[];
  collections: string[];
};

export type Placed = { id: string; tokenId: string; variantId: string; x: number; y: number; hidden: boolean };

export type NewToken = {
  imageId: Uint8Array;
  name: string;
  estimatedName?: string;
  width: number;
  height: number;
  transform: Matrix;
  collections?: string[];
  sourceImageId?: Uint8Array;
  sourceTransform?: Matrix;
  borderId?: string;
  framingEdited?: boolean;
};

export type NewVariant = {
  imageId: Uint8Array;
  transform: Matrix;
  sourceImageId?: Uint8Array;
  sourceTransform?: Matrix;
  borderId?: string;
  framingEdited?: boolean;
};

export type TokenMove = { placedId: string; at: Point };

export type TokenFit = {
  width: number;
  height: number;
  fits: {
    variantId: string;
    transform: Matrix;
    imageId?: Uint8Array;
    sourceTransform?: Matrix;
    borderId?: string | null;
    framingEdited?: boolean;
  }[];
};

export type TokenUsage = { placements: number; scenes: number };

export type RoomEvents = {
  onMap(id: string | null): void;
  onGrid(grid: Grid | null): void;
  onScenes(scenes: SceneSummary[], current: string | null): void;
  onMaps(maps: MapSummary[]): void;
  onTokens(tokens: TokenSummary[]): void;
  onBorders?(borders: BorderSummary[]): void;
  onPlaced(placed: Placed[]): void;
  onFog(fog: FogState): void;
  onPlayers(players: Player[]): void;
  onHistory(canUndo: boolean, canRedo: boolean): void;
  onRipple(point: Point): void;
  onPull(target: Camera): void;
  onStatus(status: RoomStatus): void;
  onIncompatible(serverVersion: number): void;
};

export type Room = {
  join(name: string): void;
  ripple(point: Point): void;
  pull(target: Camera, targetPlayerId?: string): void;
  setGrid(grid: Grid | null, sceneId?: string): void;
  sceneGrid(sceneId: string): Grid | null;
  createScene(mapId: Uint8Array, grid: Grid | null, current: boolean, name: string): void;
  sceneFromMap(mapId: string): void;
  setMapGrid(mapId: string, grid: Grid): void;
  deleteMap(mapId: string): void;
  showScene(id: string): void;
  createToken(token: NewToken): void;
  sizeToken(tokenId: string, fit: TokenFit): void;
  renameToken(tokenId: string, name: string): void;
  setTokenCollections(tokenIds: string[], collections: string[]): void;
  setSceneCollections(sceneId: string, collections: string[]): void;
  setMapCollections(mapId: string, collections: string[]): void;
  addVariants(tokenId: string, variants: NewVariant[]): void;
  removeVariant(tokenId: string, variantId: string): void;
  tokenUsage(tokenId: string, variantId?: string): TokenUsage;
  deleteToken(tokenId: string): void;
  createBorder(border: NewBorder): void;
  updateBorder(border: UpdateBorder): void;
  deleteBorder(borderId: string): void;
  deleteScene(sceneId: string): void;
  placeToken(tokenId: string, at: Point): void;
  moveTokens(moves: TokenMove[], done: boolean): void;
  removeTokens(placedIds: string[]): void;
  setTokensHidden(placedIds: string[], hidden: boolean): void;
  addFogStroke(stroke: { reveal: boolean; radius: number; points: FogPoint[] }): void;
  resetFog(filled: boolean): void;
  undo(): void;
  redo(): void;
  stop(): void;
};
