import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { parseControlsDoc } from "./controls-doc.mjs";

const root = path.resolve(import.meta.dirname, "..");
const sourcePath = path.resolve(root, "../docs/controls.md");
const outDir = path.join(root, "gen");
const outPath = path.join(outDir, "controls.ts");

if (!existsSync(sourcePath)) {
  console.error(`Missing controls doc at ${sourcePath}`);
  process.exit(1);
}

const doc = parseControlsDoc(readFileSync(sourcePath, "utf8"));

mkdirSync(outDir, { recursive: true });
writeFileSync(
  outPath,
  `// Generated from ../docs/controls.md by \`npm run generate\`.
export type KeyboardControl = { readonly key: string; readonly action: string };
export type OtherControl = { readonly label: string; readonly action: string };
export type ControlsDoc = {
  readonly title: string;
  readonly keyboard: readonly KeyboardControl[];
  readonly other: readonly OtherControl[];
};

export const CONTROLS_DOC: ControlsDoc = ${JSON.stringify(doc, null, 2)} as const;
`,
);
