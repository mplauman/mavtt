"use client";

import { PlusIcon } from "lucide-react";
import Image from "next/image";
import { type ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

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
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { borderImageUrl, borderThumbUrl } from "../api";
import { cameraFor } from "../map/align";
import { type Camera, type Point, type Size } from "../map/camera";
import { IDENTITY, type Matrix, apply, invert } from "../map/grid";
import { gridOverlay } from "../map/grid-overlay";
import { MapCanvas } from "../map/map-canvas";
import type { UploadError } from "../map/upload";
import { type BorderMaskMode, type BorderSummary, type NewBorder, toHex } from "../room/room";
import { MAX_ASSET_NAME_CHARS, guessTokenName } from "./assets";
import { BorderDialog } from "./border-dialog";
import {
  bakeToken,
  fetchBorderImage,
  resolveDefaultBorderId,
  setMruBorderId,
  uploadBorder,
} from "./borders";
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
  setBorder,
  setSize,
  startResizing,
  startSizing,
} from "./token-size";

const borderUploadMessages: Record<UploadError, string> = {
  "too-large": "That border image is larger than 10 MiB.",
  unsupported: "Only PNG, JPEG and WebP images can be used as borders.",
  error: "Could not upload the border.",
};

function borderOverlayRect(
  transform: Matrix,
  imageSize: Size | null,
  rect: Point & Size,
): Point & Size {
  if (!imageSize || imageSize.width <= 0 || imageSize.height <= 0) return rect;
  const inv = invert(transform);
  if (!inv) return rect;
  const corners = [
    apply(inv, { x: 0, y: 0 }),
    apply(inv, { x: imageSize.width, y: 0 }),
    apply(inv, { x: imageSize.width, y: imageSize.height }),
    apply(inv, { x: 0, y: imageSize.height }),
  ];
  if (corners.some((c) => c === null)) return rect;
  const xs = corners.map((c) => c!.x);
  const ys = corners.map((c) => c!.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return {
    x: rect.x + minX * rect.width,
    y: rect.y + minY * rect.height,
    width: (maxX - minX) * rect.width,
    height: (maxY - minY) * rect.height,
  };
}

type Props = {
  images: Blob[];
  squares?: number;
  fits?: { squares: number; transforms: Matrix[] };
  initialNames?: string[];
  initialCollections?: string[];
  suggestions?: string[];
  borders?: BorderSummary[];
  initialBorderIds?: (string | null)[];
  onCreateBorder?: (border: NewBorder) => void;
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
  borders = [],
  initialBorderIds,
  onCreateBorder,
  onConfirm,
  onCancel,
}: Props) {
  const [drop, setDrop] = useState(() =>
    fits
      ? startResizing(
          images.map((image, i) => {
            const initialId = initialBorderIds?.[i] ?? null;
            const borderId = initialId && borders.some((b) => b.id === initialId) ? initialId : null;
            return { image, transform: fits.transforms[i] ?? IDENTITY, borderId };
          }),
          fits.squares,
        )
      : startSizing(images, squares, resolveDefaultBorderId(borders)),
  );
  const [names, setNames] = useState<string[]>(() => initialNames ?? []);
  const [collections, setCollections] = useState<string[]>(() => initialCollections ?? []);
  const [borderPopoverOpen, setBorderPopoverOpen] = useState(false);
  const [borderSizes, setBorderSizes] = useState<Record<string, Size>>({});
  const [baking, setBaking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingBorderUpload, setPendingBorderUpload] = useState<{
    image: File;
    sourceImageId: Uint8Array;
  } | null>(null);
  const [uploadingBorder, setUploadingBorder] = useState(false);
  const [borderDialogError, setBorderDialogError] = useState<string | null>(null);
  const [pendingBorderImageId, setPendingBorderImageId] = useState<string | null>(null);
  const borderFileInputRef = useRef<HTMLInputElement>(null);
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

  const pendingMatch = pendingBorderImageId
    ? (borders.find((b) => b.imageId === pendingBorderImageId) ?? null)
    : null;

  useEffect(() => {
    if (pendingMatch) setMruBorderId(pendingMatch.id);
  }, [pendingMatch]);

  const activeBorderId = pendingMatch ? pendingMatch.id : (item?.borderId ?? null);
  const activeBorder = activeBorderId ? (borders.find((b) => b.id === activeBorderId) ?? null) : null;
  const activeBorderSize = activeBorder ? (borderSizes[activeBorder.imageId] ?? null) : null;
  const overlayRect = activeBorder
    ? borderOverlayRect(activeBorder.transform, activeBorderSize, rect)
    : rect;

  const onCamera = useCallback((next: Camera) => {
    camera.current = next;
    setLoaded(true);
  }, []);

  const handleBorderFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError(null);
    setBorderDialogError(null);
    setUploadingBorder(true);
    try {
      const result = await uploadBorder(file);
      if (!result.ok) {
        setError(borderUploadMessages[result.error]);
        return;
      }
      setPendingBorderUpload({ image: file, sourceImageId: result.id });
    } finally {
      setUploadingBorder(false);
    }
  };

  const handleBorderDialogConfirm = async (result: {
    name: string;
    overlay: Blob;
    mask: Blob;
    transform: Matrix;
    sourceTransform: Matrix;
    maskMode: BorderMaskMode;
  }) => {
    if (!pendingBorderUpload || !onCreateBorder) return;
    setUploadingBorder(true);
    setBorderDialogError(null);
    try {
      const [overlayRes, maskRes] = await Promise.all([
        uploadBorder(result.overlay),
        uploadBorder(result.mask),
      ]);
      if (!overlayRes.ok || !maskRes.ok) {
        setBorderDialogError("Could not upload the border image.");
        return;
      }
      setPendingBorderImageId(toHex(overlayRes.id));
      onCreateBorder({
        name: result.name,
        imageId: overlayRes.id,
        maskImageId: maskRes.id,
        transform: result.transform,
        sourceImageId: pendingBorderUpload.sourceImageId,
        sourceTransform: result.sourceTransform,
        maskMode: result.maskMode,
      });
      setPendingBorderUpload(null);
    } finally {
      setUploadingBorder(false);
    }
  };

  const step = async (skip: boolean) => {
    if (!item || baking || (!skip && !camera.current)) return;
    const transform = camera.current ? fittedTransform(camera.current, item.squares) : IDENTITY;
    const dropWithPending = pendingMatch ? setBorder(drop, pendingMatch.id) : drop;
    const next = advanceSizing(dropWithPending, transform, skip);
    if (!isSized(next)) {
      camera.current = null;
      setLoaded(false);
      setPendingBorderImageId(null);
      setDrop(next);
      return;
    }

    const kept = keptTokens(next);
    const keptNames =
      drop.size === "shared"
        ? [names[0] ?? ""]
        : drop.size === "each"
          ? next.items.flatMap((entry, i) => (entry.skipped ? [] : [names[i] ?? ""]))
          : [];

    if (!fits && borders.length > 0) {
      setMruBorderId(kept[kept.length - 1]?.borderId ?? item.borderId ?? null);
    }

    const needsBake = kept.some((entry) => entry.borderId != null && borders.some((b) => b.id === entry.borderId));
    if (!needsBake) {
      onConfirm(kept, collections, keptNames);
      return;
    }

    setBaking(true);
    setError(null);
    try {
      const borderCache = new Map<string, Promise<{ overlay: Blob; mask: Blob; transform: Matrix }>>();
      const loadBorderAssets = (border: BorderSummary) => {
        let cached = borderCache.get(border.id);
        if (!cached) {
          cached = Promise.all([
            fetchBorderImage(border.imageId),
            fetchBorderImage(border.maskImageId),
          ]).then(([overlay, mask]) => ({ overlay, mask, transform: border.transform }));
          borderCache.set(border.id, cached);
        }
        return cached;
      };

      const bakedEntries = await Promise.all(
        kept.map(async (entry) => {
          if (!entry.borderId) return entry;
          const border = borders.find((b) => b.id === entry.borderId);
          if (!border) return { ...entry, borderId: null };
          const { overlay, mask, transform: borderTransform } = await loadBorderAssets(border);
          const baked = await bakeToken(
            entry.image,
            entry.transform,
            overlay,
            mask,
            borderTransform,
            entry.squares,
          );
          return { ...entry, baked: { image: baked.image, transform: baked.transform } };
        }),
      );
      onConfirm(bakedEntries, collections, keptNames);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not bake token.");
    } finally {
      setBaking(false);
    }
  };

  if (!item) return null;

  const nameIndex = drop.size === "shared" ? 0 : drop.index;
  const currentName = names[nameIndex] ?? "";

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && !baking && onCancel()}>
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
            <div className="flex items-center gap-2">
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
              {(borders.length > 0 || onCreateBorder) && (
                <Popover open={borderPopoverOpen} onOpenChange={setBorderPopoverOpen}>
                  <PopoverTrigger asChild>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-label="Token border"
                      className="gap-1.5"
                    >
                      {activeBorder ? (
                        <>
                          <Image
                            src={borderThumbUrl(activeBorder.imageId)}
                            alt=""
                            width={16}
                            height={16}
                            unoptimized
                            className="size-4 shrink-0 rounded-xs object-contain"
                          />
                          <span className="max-w-28 truncate">{activeBorder.name || "Untitled border"}</span>
                        </>
                      ) : (
                        <span>No border</span>
                      )}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="end" className="w-56 p-1.5">
                    <div className="flex flex-col gap-0.5">
                      <Button
                        type="button"
                        variant={activeBorderId === null ? "secondary" : "ghost"}
                        size="sm"
                        className="w-full justify-start"
                        onClick={() => {
                          setPendingBorderImageId(null);
                          setDrop((d) => setBorder(d, null));
                          if (borders.length > 0) setMruBorderId(null);
                          setBorderPopoverOpen(false);
                        }}
                      >
                        None
                      </Button>
                      {borders.map((border) => (
                        <Button
                          key={border.id}
                          type="button"
                          variant={activeBorderId === border.id ? "secondary" : "ghost"}
                          size="sm"
                          className="w-full justify-start gap-2"
                          onClick={() => {
                            setPendingBorderImageId(null);
                            setDrop((d) => setBorder(d, border.id));
                            setMruBorderId(border.id);
                            setBorderPopoverOpen(false);
                          }}
                        >
                          <Image
                            src={borderThumbUrl(border.imageId)}
                            alt=""
                            width={20}
                            height={20}
                            unoptimized
                            className="size-5 shrink-0 rounded-xs object-contain"
                          />
                          <span className="truncate">{border.name || "Untitled border"}</span>
                        </Button>
                      ))}
                      {onCreateBorder && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={uploadingBorder}
                          className="mt-1 w-full justify-start gap-1.5 border-t border-border pt-1.5"
                          onClick={() => {
                            setBorderPopoverOpen(false);
                            borderFileInputRef.current?.click();
                          }}
                        >
                          <PlusIcon className="size-3.5" />
                          Add border
                        </Button>
                      )}
                    </div>
                  </PopoverContent>
                </Popover>
              )}
              {onCreateBorder && (
                <input
                  ref={borderFileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  aria-label="Upload border image"
                  className="hidden"
                  onChange={(event) => void handleBorderFileChange(event)}
                />
              )}
            </div>
          </div>
          <div className="relative mx-auto overflow-hidden rounded-md" style={{ width: PREVIEW_PX, height: PREVIEW_PX }}>
            <MapCanvas
              key={drop.index}
              image={item.image}
              fitInside={rect}
              startCamera={startCamera}
              zoomControls
              onCameraChange={onCamera}
            />
            {activeBorder && (
              <Image
                src={borderImageUrl(activeBorder.imageId)}
                alt=""
                width={Math.max(1, Math.round(overlayRect.width))}
                height={Math.max(1, Math.round(overlayRect.height))}
                unoptimized
                data-testid="border-preview"
                className="pointer-events-none absolute max-w-none"
                style={{
                  left: overlayRect.x,
                  top: overlayRect.y,
                  width: overlayRect.width,
                  height: overlayRect.height,
                }}
                onLoad={(event) => {
                  const { naturalWidth, naturalHeight } = event.currentTarget;
                  if (naturalWidth > 0 && naturalHeight > 0) {
                    setBorderSizes((prev) => ({
                      ...prev,
                      [activeBorder.imageId]: { width: naturalWidth, height: naturalHeight },
                    }));
                  }
                }}
              />
            )}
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
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={baking} onClick={onCancel}>
              Cancel
            </Button>
            {canSkip(drop) && (
              <Button variant="outline" disabled={baking} onClick={() => void step(true)}>
                Skip
              </Button>
            )}
            <Button disabled={!loaded || baking} onClick={() => void step(false)}>
              {isLastToken(drop) ? (fits ? "Save" : "Import") : "Next"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {pendingBorderUpload && (
        <BorderDialog
          image={pendingBorderUpload.image}
          initialName={guessTokenName(pendingBorderUpload.image.name)}
          busy={uploadingBorder}
          error={borderDialogError}
          onConfirm={handleBorderDialogConfirm}
          onCancel={() => {
            if (!uploadingBorder) {
              setPendingBorderUpload(null);
              setBorderDialogError(null);
            }
          }}
        />
      )}
    </>
  );
}
