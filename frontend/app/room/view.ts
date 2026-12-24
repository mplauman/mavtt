export const VIEWS = ["player", "gm"] as const;

export type View = (typeof VIEWS)[number];

export const DEFAULT_VIEW: View = "player";

const VIEW_KEY = "mavtt:view";

export function parseView(raw: string | null): View {
  return raw !== null && (VIEWS as readonly string[]).includes(raw) ? (raw as View) : DEFAULT_VIEW;
}

export function loadView(storage: Storage = localStorage): View {
  try {
    return parseView(storage.getItem(VIEW_KEY));
  } catch {
    return DEFAULT_VIEW;
  }
}

export function saveView(view: View, storage: Storage = localStorage): void {
  try {
    storage.setItem(VIEW_KEY, view);
  } catch {
  }
}

export function isGmView(view: View): boolean {
  return view === "gm";
}

export function canSeeHidden(view: View): boolean {
  return view === "gm";
}

export function canEditFog(view: View): boolean {
  return view === "gm";
}
