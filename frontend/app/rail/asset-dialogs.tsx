"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

import { AlignDialog } from "../map/align-dialog";
import type { Grid } from "../map/grid";
import { Notice } from "../map/notice";
import type { UploadError } from "../map/upload";
import { type BorderSummary, type NewBorder, type TokenFit, fromHex } from "../room/room";
import { guessTokenName } from "./assets";
import type { RailFocus } from "./focus";
import { TokenDialog } from "./token-dialog";
import { type Sizing as SizedImage } from "./token-size";
import { uploadToken } from "./tokens";
import type { Deleting, EditedTokenVariant, Editing, Sizing } from "./use-asset-actions";

const bakedUploadMessages: Record<UploadError, string> = {
  "too-large": "That token image is larger than 10 MiB.",
  unsupported: "Only PNG, JPEG and WebP images can be used as tokens.",
  error: "Could not upload the token.",
};

function buildUnbakedVariantFit(item: SizedImage<Blob>, variant: EditedTokenVariant): TokenFit["fits"][number] {
  if (variant.borderId !== null && (item.borderId ?? null) === null) {
    return {
      variantId: variant.id,
      imageId: fromHex(variant.sourceImageId ?? variant.imageId),
      transform: item.transform,
      sourceTransform: item.transform,
      borderId: null,
      framingEdited: true,
    };
  }
  return {
    variantId: variant.id,
    transform: item.transform,
    sourceTransform: item.transform,
    framingEdited: true,
  };
}

export function buildSyncTokenFits(
  sized: SizedImage<Blob>[],
  images: Blob[],
  variants: EditedTokenVariant[],
): TokenFit["fits"] {
  return sized.flatMap((item) => {
    const variant = variants[images.indexOf(item.image)];
    return variant ? [buildUnbakedVariantFit(item, variant)] : [];
  });
}

export async function uploadAndBuildTokenFits(
  sized: SizedImage<Blob>[],
  images: Blob[],
  variants: EditedTokenVariant[],
): Promise<{ ok: true; fits: TokenFit["fits"] } | { ok: false; error: string }> {
  const fits: TokenFit["fits"] = [];
  for (const item of sized) {
    const variant = variants[images.indexOf(item.image)];
    if (!variant) continue;
    if (item.baked) {
      const res = await uploadToken(item.baked.image);
      if (!res.ok) return { ok: false, error: bakedUploadMessages[res.error] };
      fits.push({
        variantId: variant.id,
        imageId: res.id,
        transform: item.baked.transform,
        sourceTransform: item.transform,
        borderId: item.borderId ?? null,
        framingEdited: true,
      });
    } else {
      fits.push(buildUnbakedVariantFit(item, variant));
    }
  }
  return { ok: true, fits };
}

export function collectionsChanged(a: readonly string[], b: readonly string[]): boolean {
  const norm = (list: readonly string[]) => new Set(list.map((c) => c.trim().toLowerCase()).filter(Boolean));
  const setA = norm(a);
  const setB = norm(b);
  if (setA.size !== setB.size) return true;
  for (const tag of setA) {
    if (!setB.has(tag)) return true;
  }
  return false;
}

const times = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function deleteMessage(deleting: Deleting): string {
  if (deleting.kind === "map") {
    if (deleting.scenes === 0) return "This removes the map for everyone, and can't be undone.";
    const scenes = times(deleting.scenes, "scene");
    return `It's used by ${scenes}. Deleting it removes ${deleting.scenes === 1 ? "that scene" : "those scenes"} and the tokens placed on them too, for everyone, and can't be undone.`;
  }
  const { kind, usage } = deleting;
  if (kind === "scene") {
    return "This removes the scene and the tokens placed on it for everyone, and can't be undone. Its map is kept.";
  }
  const what = kind === "variant" ? "variant" : "token";
  const verb = kind === "variant" ? "Removing" : "Deleting";
  if (!usage || usage.placements === 0) return `This removes the ${what} for everyone, and can't be undone.`;
  return `It's placed ${times(usage.placements, "time")} on ${times(usage.scenes, "scene")}. ${verb} it removes those too, for everyone, and can't be undone.`;
}

export function AssetDialogs({
  uploading,
  uploadError,
  loadError,
  editing,
  onCancelEdit,
  deleting,
  onCancelDelete,
  onConfirmDelete,
  sizing,
  onCancelSizing,
  onConfirmSizing,
  collections,
  effectiveFocus,
  borders = [],
  onCreateBorder,
  onResetGrid,
  onSetGrid,
  onSetMapGrid,
  onSizeToken,
  onRenameToken,
  onSetTokenCollections,
}: {
  uploading: boolean;
  uploadError: string | null;
  loadError: boolean;
  editing: Editing | null;
  onCancelEdit: () => void;
  deleting: Deleting | null;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
  sizing: Sizing | null;
  onCancelSizing: () => void;
  onConfirmSizing: (sized: SizedImage<Blob>[], selectedCollections: string[], names: string[]) => void;
  collections: string[];
  effectiveFocus: RailFocus;
  borders?: BorderSummary[];
  onCreateBorder?: (border: NewBorder) => void;
  onResetGrid?: (sceneId: string) => void;
  onSetGrid?: (sceneId: string, grid: Grid) => void;
  onSetMapGrid?: (mapId: string, grid: Grid) => void;
  onSizeToken?: (tokenId: string, fit: TokenFit) => void;
  onRenameToken?: (tokenId: string, name: string) => void;
  onSetTokenCollections?: (tokenIds: string[], collections: string[]) => void;
}) {
  const [savingBaked, setSavingBaked] = useState(false);
  const [bakedError, setBakedError] = useState<string | null>(null);

  return (
    <>
      {(uploading || savingBaked) && <Notice>Uploading…</Notice>}
      {(uploadError || bakedError) && <Notice alert>{uploadError ?? bakedError}</Notice>}
      {loadError && <Notice alert>Could not load the image.</Notice>}
      {(editing?.kind === "scene" || editing?.kind === "map") && (
        <AlignDialog
          images={[editing.image]}
          grid={editing.grid}
          onReset={
            editing.kind === "scene" && editing.gridOverride && onResetGrid
              ? () => {
                  onCancelEdit();
                  onResetGrid(editing.id);
                }
              : undefined
          }
          onConfirm={(aligned) => {
            onCancelEdit();
            const grid = aligned[0]?.grid;
            if (!grid) return;
            if (editing.kind === "map") onSetMapGrid?.(editing.id, grid);
            else onSetGrid?.(editing.id, grid);
          }}
          onCancel={onCancelEdit}
        />
      )}
      {editing?.kind === "token" && (
        <TokenDialog
          images={editing.images}
          fits={{ squares: editing.squares, transforms: editing.variants.map((v) => v.sourceTransform) }}
          initialBorderIds={editing.variants.map((v) => v.borderId)}
          initialNames={[editing.name]}
          initialCollections={editing.collections}
          suggestions={collections}
          borders={borders}
          onCreateBorder={onCreateBorder}
          onConfirm={(sized, nextCollections, nextNames) => {
            const current = editing;
            onCancelEdit();
            const squares = sized[0]?.squares;
            if (squares === undefined) return;
            const applyTokenUpdates = (fits: TokenFit["fits"]) => {
              onSizeToken?.(current.id, { width: squares, height: squares, fits });
              const nextName = nextNames[0] ?? "";
              if (nextName.trim() !== current.name) {
                onRenameToken?.(current.id, nextName);
              }
              if (collectionsChanged(current.collections, nextCollections)) {
                onSetTokenCollections?.([current.id], nextCollections);
              }
            };
            if (!sized.some((item) => item.baked !== undefined)) {
              applyTokenUpdates(buildSyncTokenFits(sized, current.images, current.variants));
              return;
            }
            void (async () => {
              setBakedError(null);
              setSavingBaked(true);
              try {
                const res = await uploadAndBuildTokenFits(sized, current.images, current.variants);
                if (!res.ok) {
                  setBakedError(res.error);
                  return;
                }
                applyTokenUpdates(res.fits);
              } finally {
                setSavingBaked(false);
              }
            })();
          }}
          onCancel={onCancelEdit}
        />
      )}
      {deleting && (
        <Dialog open onOpenChange={(isOpen) => !isOpen && onCancelDelete()}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {deleting.kind === "variant" ? `Remove a variant of ${deleting.name}?` : `Delete ${deleting.name}?`}
              </DialogTitle>
              <DialogDescription>{deleteMessage(deleting)}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={onCancelDelete}>
                Cancel
              </Button>
              <Button variant="destructive" onClick={onConfirmDelete}>
                {deleting.kind === "variant" ? "Remove" : "Delete"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {sizing && (
        <TokenDialog
          images={sizing.fresh.map((f) => f.image)}
          squares={sizing.token?.width}
          initialNames={sizing.token ? undefined : sizing.fresh.map((f) => guessTokenName(f.image.name))}
          initialCollections={sizing.token ? undefined : effectiveFocus.kind === "collection" ? [effectiveFocus.name] : []}
          suggestions={collections}
          borders={borders}
          onCreateBorder={onCreateBorder}
          onConfirm={onConfirmSizing}
          onCancel={onCancelSizing}
        />
      )}
    </>
  );
}
