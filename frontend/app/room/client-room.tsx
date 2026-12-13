"use client";

import dynamic from "next/dynamic";

/**
 * The room, rendered only in the browser: PixiJS needs a real DOM, and the
 * name prompt reads `localStorage`.
 */
export const ClientRoom = dynamic(() => import("./room-view").then((m) => m.RoomView), {
  ssr: false,
});
