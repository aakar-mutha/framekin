import { env } from "~/env";

export function apiBaseUrl(): string {
  return env.NEXT_PUBLIC_API_URL.replace(/\/$/, "");
}

export function videoThumbnailUrl(videoId: string): string {
  return `${apiBaseUrl()}/videos/${encodeURIComponent(videoId)}/thumbnail`;
}

export function videoPlaybackUrl(videoId: string): string {
  return `${apiBaseUrl()}/videos/${encodeURIComponent(videoId)}/playback`;
}
