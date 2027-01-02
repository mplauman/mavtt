"use client";

import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import {
  type Alignment,
  MAX_UNIT_CHARS,
  SCALES,
  advance,
  alignedTransform,
  cameraFor,
  isDone,
  isLast,
  isValidDistance,
  isValidUnit,
  kept,
  scaleOf,
  setCurrent,
  setScale,
  setShow,
  startDrop,
  startEdit,
} from "./align";
import { AlignmentDialog } from "./alignment-dialog";
import { type Camera } from "./camera";
import { type Grid, IDENTITY } from "./grid";

type Props = {
  images: Blob[];
  grid?: Grid;
  onConfirm: (aligned: Alignment<Blob>[]) => void;
  onCancel: () => void;
  onReset?: () => void;
};

export function AlignDialog({ images, grid, onConfirm, onCancel, onReset }: Props) {
  const [drop, setDrop] = useState(() => (grid && images[0] ? startEdit(images[0], grid) : startDrop(images)));
  const [startCamera] = useState(() => (grid ? cameraFor(grid.transform) : null));
  const [distanceText, setDistanceText] = useState(() => String(drop.items[0]?.grid.distance ?? SCALES[0].distance));
  const showId = useId();
  const currentId = useId();
  const item = drop.items[drop.index];
  const several = drop.items.length > 1;
  const parsedDistance = Number(distanceText);
  const distanceValid = distanceText.trim() !== "" && isValidDistance(parsedDistance);
  const unitValid = item ? isValidUnit(item.grid.unit) : true;

  const step = (camera: Camera | null, skip: boolean) => {
    if (!skip && (!camera || !distanceValid || !unitValid)) return;
    const transform = camera ? alignedTransform(camera) : IDENTITY;
    const next = advance(drop, transform, skip);
    if (isDone(next)) {
      onConfirm(kept(next));
    } else {
      setDrop(next);
      setDistanceText(String(next.items[next.index]?.grid.distance ?? SCALES[0].distance));
    }
  };

  if (!item) return null;

  return (
    <AlignmentDialog
      title={<>Align map{several && ` ${drop.index + 1} of ${drop.items.length}`}</>}
      description="Pan and zoom until the map's grid lines up with the squares."
      image={item.image}
      canvasKey={drop.index}
      startCamera={startCamera}
      contentClassName="w-[min(64rem,calc(100%-2rem))] max-w-none sm:max-w-none"
      previewClassName="h-[min(70vh,40rem)]"
      grid={{ testId: "alignment-grid" }}
      canConfirm={distanceValid && unitValid}
      confirmLabel={isLast(drop) ? (grid ? "Save" : "Import") : "Next"}
      onSkip={several ? () => step(null, true) : undefined}
      onConfirm={(camera) => step(camera, false)}
      onCancel={onCancel}
      headerControls={
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <Checkbox
              id={showId}
              checked={item.grid.show}
              onCheckedChange={(checked) => setDrop((d) => setShow(d, checked === true))}
            />
            <Label htmlFor={showId}>Show grid in play</Label>
          </div>
          <div className="flex items-center gap-1.5">
            <Select
              value={scaleOf(item.grid)?.label ?? "custom"}
              onValueChange={(label) => {
                const scale = SCALES.find((s) => s.label === label);
                if (!scale) return;
                setDrop((d) => setScale(d, scale));
                setDistanceText(String(scale.distance));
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
                {!scaleOf(item.grid) && (
                  <SelectItem value="custom" disabled>
                    Custom
                  </SelectItem>
                )}
              </SelectContent>
            </Select>
            <Input
              type="number"
              aria-label="Square distance"
              min="0"
              step="any"
              className="h-8 w-20"
              value={distanceText}
              aria-invalid={!distanceValid || undefined}
              onChange={(event) => {
                const value = event.target.value;
                setDistanceText(value);
                const numeric = Number(value);
                if (value.trim() !== "" && isValidDistance(numeric)) {
                  setDrop((d) => setScale(d, { distance: numeric, unit: item.grid.unit }));
                }
              }}
            />
            <Input
              type="text"
              aria-label="Square unit"
              maxLength={MAX_UNIT_CHARS}
              className="h-8 w-20"
              placeholder="ft"
              value={item.grid.unit}
              aria-invalid={!unitValid || undefined}
              onChange={(event) => {
                const unit = event.target.value;
                setDrop((d) => setScale(d, { distance: item.grid.distance, unit }));
              }}
            />
          </div>
        </div>
      }
      footerStart={
        grid ? (
          onReset ? (
            <Button variant="outline" onClick={onReset}>
              Reset to map grid
            </Button>
          ) : (
            <div />
          )
        ) : (
          <div className="flex items-center gap-2">
            <Checkbox
              id={currentId}
              checked={item.current}
              onCheckedChange={(checked) => setDrop((d) => setCurrent(d, checked === true))}
            />
            <Label htmlFor={currentId}>Make current</Label>
          </div>
        )
      }
    />
  );
}
