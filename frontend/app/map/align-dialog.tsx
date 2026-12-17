"use client";

import { type CSSProperties, useCallback, useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import {
  type Alignment,
  SCALES,
  SQUARE_PX,
  advance,
  alignedTransform,
  isDone,
  isLast,
  kept,
  scaleOf,
  setCurrent,
  setScale,
  setShow,
  startDrop,
} from "./align";
import { type Camera } from "./camera";
import { IDENTITY } from "./grid";
import { MapCanvas } from "./map-canvas";

/**
 * Grid lines every `SQUARE_PX` from the top-left corner, styled like the
 * map's own grid: a light 1 px line over a dark halo.
 */
const gridOverlay: CSSProperties = {
  backgroundImage: [
    "linear-gradient(to right, rgb(255 255 255 / 0.6) 1px, transparent 1px)",
    "linear-gradient(to bottom, rgb(255 255 255 / 0.6) 1px, transparent 1px)",
    "linear-gradient(to right, rgb(0 0 0 / 0.3) 3px, transparent 3px)",
    "linear-gradient(to bottom, rgb(0 0 0 / 0.3) 3px, transparent 3px)",
  ].join(", "),
  backgroundSize: `${SQUARE_PX}px ${SQUARE_PX}px`,
  backgroundPosition: "0 0, 0 0, -1px 0, 0 -1px",
};

type Props = {
  /** The dropped images, in the order they are aligned. */
  images: Blob[];
  /** Called with the images that weren't skipped, once the last is done. */
  onConfirm: (aligned: Alignment<Blob>[]) => void;
  /** Called when the dialog is closed or cancelled; nothing is shared. */
  onCancel: () => void;
};

/**
 * A modal dialog that steps through dropped images, each shown under a
 * fixed-size grid to pan and zoom into line with the image's own.
 */
export function AlignDialog({ images, onConfirm, onCancel }: Props) {
  const [drop, setDrop] = useState(() => startDrop(images));
  const camera = useRef<Camera | null>(null);
  const showId = useId();
  const currentId = useId();
  const item = drop.items[drop.index];
  const several = drop.items.length > 1;

  const onCamera = useCallback((next: Camera) => {
    camera.current = next;
  }, []);

  const step = (skip: boolean) => {
    const transform = camera.current ? alignedTransform(camera.current) : IDENTITY;
    camera.current = null;
    const next = advance(drop, transform, skip);
    if (isDone(next)) {
      onConfirm(kept(next));
    } else {
      setDrop(next);
    }
  };

  if (!item) return null;

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="w-[min(64rem,calc(100%-2rem))] max-w-none sm:max-w-none">
        {/* Room on the right for the close button. */}
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 pr-8">
          <DialogHeader>
            <DialogTitle>
              Align map{several && ` ${drop.index + 1} of ${drop.items.length}`}
            </DialogTitle>
            <DialogDescription>
              Pan and zoom until the map&apos;s grid lines up with the squares.
            </DialogDescription>
          </DialogHeader>
          {/* The map's own grid settings; making it current belongs to the drop. */}
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2">
              <Checkbox
                id={showId}
                checked={item.grid.show}
                onCheckedChange={(checked) => setDrop((d) => setShow(d, checked === true))}
              />
              <Label htmlFor={showId}>Show grid</Label>
            </div>
            <Select
              value={scaleOf(item.grid)?.label}
              onValueChange={(label) => {
                const scale = SCALES.find((s) => s.label === label);
                if (scale) setDrop((d) => setScale(d, scale));
              }}
            >
              <SelectTrigger size="sm" aria-label="Square size">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SCALES.map((scale) => (
                  <SelectItem key={scale.label} value={scale.label}>
                    {scale.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <div className="relative h-[min(70vh,40rem)] overflow-hidden rounded-md">
          <MapCanvas key={drop.index} image={item.image} onCameraChange={onCamera} />
          {/* The preview shows the scene as it will load: no grid unless shown. */}
          {item.grid.show && (
            <div aria-hidden data-testid="alignment-grid" className="pointer-events-none absolute inset-0" style={gridOverlay} />
          )}
        </div>
        <DialogFooter className="sm:justify-between">
          <div className="flex items-center gap-2">
            <Checkbox
              id={currentId}
              checked={item.current}
              onCheckedChange={(checked) => setDrop((d) => setCurrent(d, checked === true))}
            />
            <Label htmlFor={currentId}>Make current</Label>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={onCancel}>
              Cancel
            </Button>
            {several && (
              <Button variant="outline" onClick={() => step(true)}>
                Skip
              </Button>
            )}
            <Button onClick={() => step(false)}>{isLast(drop) ? "Confirm" : "Next"}</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
