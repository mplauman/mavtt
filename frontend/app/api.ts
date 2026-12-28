const API_BASE = "/api";

export const mapUploadUrl = (name = ""): string =>
  name ? `${API_BASE}/map?name=${encodeURIComponent(name)}` : `${API_BASE}/map`;

export const mapUrl = (id: string): string => `${API_BASE}/map/${id}`;

export const mapThumbUrl = (id: string): string => `${API_BASE}/map/${id}/thumb`;

export const tokenUploadUrl = (): string => `${API_BASE}/token`;

export const tokenImageUrl = (imageId: string): string => `${API_BASE}/token/${imageId}`;

export const tokenThumbUrl = (imageId: string): string => `${API_BASE}/token/${imageId}/thumb`;

export const borderUploadUrl = (): string => `${API_BASE}/border`;

export const borderImageUrl = (id: string): string => `${API_BASE}/border/${id}`;

export const borderThumbUrl = (id: string): string => `${API_BASE}/border/${id}/thumb`;

export const reportUrl = (): string => `${API_BASE}/report`;

export function roomUrl(location: Location = window.location): string {
  const scheme = location.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${location.host}${API_BASE}/ws`;
}
