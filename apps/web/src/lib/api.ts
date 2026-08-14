import type { CreativeGroupsResponse, MatchItem } from "./matching-types";

import { apiBaseUrl } from "./urls";

export const groupsQueryKey = ["groups"] as const;
export const videosQueryKey = ["videos"] as const;
export const matchQueryKeyPrefix = ["match"] as const;

export type VideoApiItem = {
  video_id: string;
  width: number;
  height: number;
  aspect_ratio: string;
  ratio_bucket: string;
  filename: string;
  status: string;
  error: string | null;
};

function getErrorMessage(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null || !("error" in body)) {
    return undefined;
  }
  const { error } = body;
  return typeof error === "string" ? error : undefined;
}

function readRecord(body: object): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    row[key] = value;
  }
  return row;
}

function isGroupVideoFields(body: unknown): boolean {
  if (typeof body !== "object" || body === null) {
    return false;
  }
  const row = readRecord(body);
  return (
    typeof row.video_id === "string" &&
    typeof row.filename === "string" &&
    typeof row.ratio_bucket === "string" &&
    typeof row.status === "string"
  );
}

function isCreativeGroup(body: unknown): boolean {
  if (typeof body !== "object" || body === null) {
    return false;
  }
  const row = readRecord(body);
  return Array.isArray(row.members) && row.members.every(isGroupVideoFields);
}

function isCreativeGroupsResponse(
  body: unknown,
): body is CreativeGroupsResponse {
  if (typeof body !== "object" || body === null) {
    return false;
  }
  const row = readRecord(body);
  if (!Array.isArray(row.groups) || !row.groups.every(isCreativeGroup)) {
    return false;
  }
  if (!Array.isArray(row.shelf) || !row.shelf.every(isGroupVideoFields)) {
    return false;
  }
  if (typeof row.fingerprint_version !== "string") {
    return false;
  }
  return typeof row.matching_in_progress === "boolean";
}

function isDeleteResponse(body: unknown): body is { deleted: string } {
  return (
    typeof body === "object" &&
    body !== null &&
    "deleted" in body &&
    typeof body.deleted === "string"
  );
}

function isVideoApiItem(body: unknown): body is VideoApiItem {
  if (typeof body !== "object" || body === null) {
    return false;
  }
  const row = readRecord(body);
  return (
    typeof row.video_id === "string" &&
    typeof row.filename === "string" &&
    typeof row.ratio_bucket === "string" &&
    typeof row.status === "string" &&
    typeof row.width === "number" &&
    typeof row.height === "number" &&
    typeof row.aspect_ratio === "string"
  );
}

function isMatchItem(body: unknown): body is MatchItem {
  if (typeof body !== "object" || body === null) {
    return false;
  }
  const row = readRecord(body);
  return (
    typeof row.video_id === "string" &&
    typeof row.filename === "string" &&
    typeof row.confidence === "number"
  );
}

async function readError(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    return getErrorMessage(body) ?? `Request failed (${response.status})`;
  } catch {
    return `Request failed (${response.status})`;
  }
}

export async function fetchGroups(): Promise<CreativeGroupsResponse> {
  const response = await fetch(`${apiBaseUrl()}/groups`);
  if (!response.ok) {
    throw new Error(await readError(response));
  }
  const body: unknown = await response.json();
  if (!isCreativeGroupsResponse(body)) {
    throw new Error("Invalid groups response");
  }
  return body;
}

/** Demo contract: GET /videos (?ratio=). */
export async function fetchVideos(ratio?: string): Promise<VideoApiItem[]> {
  const url = new URL(`${apiBaseUrl()}/videos`);
  if (ratio) {
    url.searchParams.set("ratio", ratio);
  }
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(await readError(response));
  }
  const body: unknown = await response.json();
  if (!Array.isArray(body) || !body.every(isVideoApiItem)) {
    throw new Error("Invalid videos response");
  }
  return body;
}

/** Demo contract: GET /match?video_id=. */
export async function fetchMatches(videoId: string): Promise<MatchItem[]> {
  const url = new URL(`${apiBaseUrl()}/match`);
  url.searchParams.set("video_id", videoId);
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(await readError(response));
  }
  const body: unknown = await response.json();
  if (!Array.isArray(body) || !body.every(isMatchItem)) {
    throw new Error("Invalid match response");
  }
  return body;
}

export function matchesQueryKey(videoId: string) {
  return ["match", videoId] as const;
}

export async function deleteVideo(
  videoId: string,
): Promise<{ deleted: string }> {
  const response = await fetch(
    `${apiBaseUrl()}/videos/${encodeURIComponent(videoId)}`,
    { method: "DELETE" },
  );
  if (!response.ok) {
    throw new Error(await readError(response));
  }
  const body: unknown = await response.json();
  if (!isDeleteResponse(body)) {
    throw new Error("Invalid delete response");
  }
  return body;
}

export async function uploadVideos(files: FileList): Promise<VideoApiItem[]> {
  const formData = new FormData();
  for (const file of Array.from(files)) {
    formData.append("files", file);
  }

  const response = await fetch(`${apiBaseUrl()}/upload`, {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    throw new Error(await readError(response));
  }

  const body: unknown = await response.json();
  if (!Array.isArray(body) || !body.every(isVideoApiItem)) {
    throw new Error("Invalid upload response");
  }
  return body;
}
