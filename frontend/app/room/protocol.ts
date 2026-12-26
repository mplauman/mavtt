const RELOADED_KEY = "mavtt:reloaded-for-protocol";

/** Reloads once per protocol version mismatch to pick up updated static assets. */
export function reloadForProtocol(serverVersion: number, reload: () => void): boolean {
  if (sessionStorage.getItem(RELOADED_KEY) === String(serverVersion)) {
    return false;
  }
  sessionStorage.setItem(RELOADED_KEY, String(serverVersion));
  reload();
  return true;
}
