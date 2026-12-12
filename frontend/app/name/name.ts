/** The name this browser last chose, kept between visits. */
const NAME_KEY = "mavtt:name";

export const MAX_NAME_LENGTH = 32;

/** The saved name, or an empty string if there is none or storage is off. */
export function loadName(storage: Storage = localStorage): string {
  try {
    return storage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
}

/** Saves `name` for the next visit; a browser that refuses just won't remember it. */
export function saveName(name: string, storage: Storage = localStorage): void {
  try {
    storage.setItem(NAME_KEY, name);
  } catch {
    // Private browsing or storage disabled: ask again next time.
  }
}

/** `raw` as a name: trimmed, or `null` if nothing is left. */
export function cleanName(raw: string): string | null {
  const name = raw.trim();
  return name === "" ? null : name;
}
