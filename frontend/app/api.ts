const API_BASE = "/api";

export const mapUploadUrl = (): string => `${API_BASE}/map`;

export const mapUrl = (id: string): string => `${API_BASE}/map/${id}`;

export const tokenUploadUrl = (): string => `${API_BASE}/token`;

export const tokenImageUrl = (imageId: string): string => `${API_BASE}/token/${imageId}`;

export function roomUrl(location: Location = window.location): string {
  const scheme = location.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${location.host}${API_BASE}/ws`;
}
