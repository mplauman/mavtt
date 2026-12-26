"use client";

import dynamic from "next/dynamic";

export const ClientAssets = dynamic(() => import("./asset-manager").then((m) => m.AssetManager), {
  ssr: false,
});
