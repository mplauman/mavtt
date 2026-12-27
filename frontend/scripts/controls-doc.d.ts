export type KeyboardControl = { readonly key: string; readonly action: string };
export type OtherControl = { readonly label: string; readonly action: string };
export type ControlsDoc = {
  readonly title: string;
  readonly keyboard: readonly KeyboardControl[];
  readonly other: readonly OtherControl[];
};

export function parseControlsDoc(markdown: string): ControlsDoc;
