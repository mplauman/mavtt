"use client";

import dynamic from "next/dynamic";

/** The map view, rendered only in the browser: PixiJS needs a real DOM. */
export const ClientMap = dynamic(() => import("./map-view").then((m) => m.MapView), {
  ssr: false,
});
