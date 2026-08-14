export function canonicalBlobPath(contentHash: string): string {
  return `videos/${contentHash}.mp4`;
}

export function tempBlobPath(uuid: string): string {
  return `videos/tmp/${uuid}.mp4`;
}

const STAGING_BLOB_PATH_RE =
  /^videos\/tmp\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.mp4$/i;

export function isStagingBlobPath(pathname: string): boolean {
  return STAGING_BLOB_PATH_RE.test(pathname);
}

/**
 * Content-addressed sample JPEG path. Safe to share across video rows only
 * while `contentHash` remains UNIQUE — deleting one row's frames would
 * otherwise corrupt another row that shares the same hash.
 */
export function frameBlobPath(
  contentHash: string,
  sampleIndex: number,
): string {
  return `frames/${contentHash}/${sampleIndex}.jpg`;
}
