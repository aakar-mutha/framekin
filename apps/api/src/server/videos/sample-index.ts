import { ClientRequestError, SAMPLE_COUNT } from "@framekin/matching";

export function validateThumbnailSampleIndex(sampleIndex: number): void {
  if (
    !Number.isInteger(sampleIndex) ||
    sampleIndex < 0 ||
    sampleIndex >= SAMPLE_COUNT
  ) {
    throw new ClientRequestError("invalid sample index", 400);
  }
}

export function parseThumbnailSampleIndex(
  sampleRaw: string | undefined,
): number | undefined {
  if (sampleRaw === undefined || sampleRaw === "") {
    return undefined;
  }

  const sampleIndex = Number(sampleRaw);
  if (!Number.isInteger(sampleIndex)) {
    throw new ClientRequestError("invalid sample index", 400);
  }

  validateThumbnailSampleIndex(sampleIndex);
  return sampleIndex;
}
