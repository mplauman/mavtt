import { type CSSProperties } from "react";

import { SQUARE_PX } from "./align";
import { type Point } from "./camera";

export function gridOverlay(corner: Point = { x: 0, y: 0 }): CSSProperties {
  const { x, y } = corner;
  return {
    backgroundImage: [
      "linear-gradient(to right, rgb(255 255 255 / 0.6) 1px, transparent 1px)",
      "linear-gradient(to bottom, rgb(255 255 255 / 0.6) 1px, transparent 1px)",
      "linear-gradient(to right, rgb(0 0 0 / 0.3) 3px, transparent 3px)",
      "linear-gradient(to bottom, rgb(0 0 0 / 0.3) 3px, transparent 3px)",
    ].join(", "),
    backgroundSize: `${SQUARE_PX}px ${SQUARE_PX}px`,
    backgroundPosition: `${x}px ${y}px, ${x}px ${y}px, ${x - 1}px ${y}px, ${x}px ${y - 1}px`,
  };
}
