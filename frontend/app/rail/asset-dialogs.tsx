"use client";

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
import type { TokenFit } from "../room/room";
import { guessTokenName } from "./assets";
import type { RailFocus } from "./focus";
import { TokenDialog } from "./token-dialog";
import { type Sizing as SizedImage } from "./token-size";
import type { Deleting, Editing, Sizing } from "./use-asset-actions";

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
  onResetGrid?: (sceneId: string) => void;
  onSetGrid?: (sceneId: string, grid: Grid) => void;
  onSetMapGrid?: (mapId: string, grid: Grid) => void;
  onSizeToken?: (tokenId: string, fit: TokenFit) => void;
  onRenameToken?: (tokenId: string, name: string) => void;
  onSetTokenCollections?: (tokenIds: string[], collections: string[]) => void;
}) {
  return (
    <>
      {uploading && <Notice>Uploading…</Notice>}
      {uploadError && <Notice alert>{uploadError}</Notice>}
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
          fits={{ squares: editing.squares, transforms: editing.variants.map((v) => v.transform) }}
          initialNames={[editing.name]}
          initialCollections={editing.collections}
          suggestions={collections}
          onConfirm={(sized, nextCollections, nextNames) => {
            onCancelEdit();
            const squares = sized[0]?.squares;
            if (squares === undefined) return;
            const fits = sized.flatMap(({ image, transform }) => {
              const variant = editing.variants[editing.images.indexOf(image)];
              return variant ? [{ variantId: variant.id, transform }] : [];
            });
            onSizeToken?.(editing.id, { width: squares, height: squares, fits });
            const nextName = nextNames[0] ?? "";
            if (nextName.trim() !== editing.name) {
              onRenameToken?.(editing.id, nextName);
            }
            if (collectionsChanged(editing.collections, nextCollections)) {
              onSetTokenCollections?.([editing.id], nextCollections);
            }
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
          onConfirm={onConfirmSizing}
          onCancel={onCancelSizing}
        />
      )}
    </>
  );
}
