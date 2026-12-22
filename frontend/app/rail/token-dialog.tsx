"use client";

import { useCallback, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { type Camera } from "../map/camera";
import { cameraFor } from "../map/align";
import { IDENTITY, type Matrix } from "../map/grid";
import { gridOverlay } from "../map/grid-overlay";
import { MapCanvas } from "../map/map-canvas";
import { MAX_ASSET_NAME_CHARS } from "./assets";
import { CollectionPicker } from "./collection-picker";
import {
  PREVIEW_PX,
  PREVIEW_SQUARE_PX,
  SIZES,
  type Sizing,
  advanceSizing,
  canSkip,
  fittedTransform,
  footprintRect,
  isLastToken,
  isSized,
  keptTokens,
  setSize,
  startResizing,
  startSizing,
} from "./token-size";

type Props = {
  images: Blob[];
  squares?: number;
  fits?: { squares: number; transforms: Matrix[] };
  initialNames?: string[];
  initialCollections?: string[];
  suggestions?: string[];
  onConfirm: (sized: Sizing<Blob>[], collections: string[], names: string[]) => void;
  onCancel: () => void;
};

export function TokenDialog({
  images,
  squares,
  fits,
  initialNames,
  initialCollections,
  suggestions = [],
  onConfirm,
  onCancel,
}: Props) {
  const [drop, setDrop] = useState(() =>
    fits
      ? startResizing(
          images.map((image, i) => ({ image, transform: fits.transforms[i] ?? IDENTITY })),
          fits.squares,
        )
      : startSizing(images, squares),
  );
  const [names, setNames] = useState<string[]>(() => initialNames ?? []);
  const [collections, setCollections] = useState<string[]>(() => initialCollections ?? []);
  const camera = useRef<Camera | null>(null);
  const [loaded, setLoaded] = useState(false);
  const item = drop.items[drop.index];
  const startTransform = fits ? item?.transform : undefined;
  const startCamera = useMemo(
    () => (startTransform ? cameraFor(startTransform, PREVIEW_SQUARE_PX, footprintRect(drop.startSquares)) : null),
    [startTransform, drop.startSquares],
  );
  const several = drop.items.length > 1;
  const rect = footprintRect(item?.squares ?? 1);

  const onCamera = useCallback((next: Camera) => {
    camera.current = next;
    setLoaded(true);
  }, []);

  const step = (skip: boolean) => {
    if (!item || (!skip && !camera.current)) return;
    const transform = camera.current ? fittedTransform(camera.current, item.squares) : IDENTITY;
    camera.current = null;
    setLoaded(false);
    const next = advanceSizing(drop, transform, skip);
    if (isSized(next)) {
      const keptNames =
        drop.size === "shared"
          ? [names[0] ?? ""]
          : drop.size === "each"
            ? next.items.flatMap((entry, i) => (entry.skipped ? [] : [names[i] ?? ""]))
            : [];
      onConfirm(keptTokens(next), collections, keptNames);
    } else {
      setDrop(next);
    }
  };

  if (!item) return null;

  const nameIndex = drop.size === "shared" ? 0 : drop.index;
  const currentName = names[nameIndex] ?? "";

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="w-auto max-w-none sm:max-w-none">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 pr-8">
          <DialogHeader>
            <DialogTitle>
              {drop.size === "fixed" ? "Fit variant" : "Size token"}
              {several && ` ${drop.index + 1} of ${drop.items.length}`}
            </DialogTitle>
            <DialogDescription>
              {drop.size === "fixed"
                ? "Pan and zoom until it sits in the token's squares."
                : "Pick its size, then pan and zoom until it sits in its squares."}
            </DialogDescription>
          </DialogHeader>
          <Select
            disabled={drop.size === "fixed"}
            value={String(item.squares)}
            onValueChange={(value) => setDrop((d) => setSize(d, Number(value)))}
          >
            <SelectTrigger size="sm" aria-label="Token size">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SIZES.map((size) => (
                <SelectItem key={size.label} value={String(size.squares)}>
                  {size.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="relative mx-auto overflow-hidden rounded-md" style={{ width: PREVIEW_PX, height: PREVIEW_PX }}>
          <MapCanvas
            key={drop.index}
            image={item.image}
            fitInside={rect}
            startCamera={startCamera}
            onCameraChange={onCamera}
          />
          <div
            aria-hidden
            data-testid="footprint"
            className="pointer-events-none absolute outline-2 -outline-offset-1 outline-primary outline-solid"
            style={{
              left: rect.x,
              top: rect.y,
              width: rect.width,
              height: rect.height,
              boxShadow: "0 0 0 9999px rgb(0 0 0 / 0.3)",
            }}
          />
          <div
            aria-hidden
            data-testid="sizing-grid"
            className="pointer-events-none absolute inset-0"
            style={gridOverlay(rect, PREVIEW_SQUARE_PX)}
          />
        </div>
        {drop.size !== "fixed" && (
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="token-name">Name</Label>
              <Input
                id="token-name"
                aria-label="Token name"
                value={currentName}
                maxLength={MAX_ASSET_NAME_CHARS}
                placeholder="Untitled token"
                onChange={(event) =>
                  setNames((prev) => {
                    const next = [...prev];
                    next[nameIndex] = event.target.value;
                    return next;
                  })
                }
              />
            </div>
            <CollectionPicker value={collections} suggestions={suggestions} onChange={setCollections} />
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          {canSkip(drop) && (
            <Button variant="outline" onClick={() => step(true)}>
              Skip
            </Button>
          )}
          <Button disabled={!loaded} onClick={() => step(false)}>
            {isLastToken(drop) ? (fits ? "Save" : "Import") : "Next"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
