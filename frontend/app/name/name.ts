const NAME_KEY = "mavtt:name";

export const MAX_NAME_LENGTH = 32;

export function loadName(storage: Storage = localStorage): string {
  try {
    return storage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
}

export function saveName(name: string, storage: Storage = localStorage): void {
  try {
    storage.setItem(NAME_KEY, name);
  } catch {
  }
}

export function cleanName(raw: string): string | null {
  const name = raw.trim();
  return name === "" ? null : name;
}
