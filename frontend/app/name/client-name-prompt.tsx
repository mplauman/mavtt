"use client";

import dynamic from "next/dynamic";

/** The name prompt, rendered only in the browser: it reads `localStorage`. */
export const ClientNamePrompt = dynamic(
  () => import("./name-prompt").then((m) => m.NamePrompt),
  { ssr: false },
);
