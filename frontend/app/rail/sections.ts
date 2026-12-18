const SECTIONS_KEY = "mavtt:rail-sections";

export type Section = "scenes" | "maps" | "tokens";

export type OpenSections = Record<Section, boolean>;

export const DEFAULT_SECTIONS: OpenSections = { scenes: false, maps: false, tokens: true };

export function loadSections(storage: Storage = localStorage): OpenSections {
  try {
    const saved: unknown = JSON.parse(storage.getItem(SECTIONS_KEY) ?? "{}");
    if (typeof saved !== "object" || saved === null) return DEFAULT_SECTIONS;
    const open = { ...DEFAULT_SECTIONS };
    for (const section of Object.keys(open) as Section[]) {
      const value = (saved as Record<string, unknown>)[section];
      if (typeof value === "boolean") open[section] = value;
    }
    return open;
  } catch {
    return DEFAULT_SECTIONS;
  }
}

export function saveSections(open: OpenSections, storage: Storage = localStorage): void {
  try {
    storage.setItem(SECTIONS_KEY, JSON.stringify(open));
  } catch {
  }
}
