import { useEffect } from "react";

import type { Camera } from "@/app/map/camera";

export const DEFAULT_PREVIEW_CAMERA: Camera = { x: 100, y: 120, scale: 0.25 };

type Props = {
  fitInside?: { width: number };
  startCamera?: Camera | null;
  onCameraChange?: (camera: Camera) => void;
  loads?: boolean;
  camera?: Camera;
};

export function PreviewMapCanvas({
  fitInside,
  startCamera,
  onCameraChange,
  loads = true,
  camera = DEFAULT_PREVIEW_CAMERA,
}: Props) {
  useEffect(() => {
    if (loads) onCameraChange?.(camera);
  }, [loads, camera, onCameraChange]);

  return <div data-testid="preview" data-fit={fitInside?.width} data-start={JSON.stringify(startCamera ?? null)} />;
}
