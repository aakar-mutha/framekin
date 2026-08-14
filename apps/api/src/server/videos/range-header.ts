import { ClientRequestError } from "@framekin/matching";

const SINGLE_BYTE_RANGE_RE = /^bytes=(\d+)-(\d*)$/;

/** Validate a single HTTP Range header for byte streaming; returns the header to pass to R2. */
export function validateByteRangeHeader(
  rangeHeader: string | null | undefined,
): string | undefined {
  if (rangeHeader === null || rangeHeader === undefined) {
    return undefined;
  }

  const trimmed = rangeHeader.trim();
  if (trimmed === "") {
    return undefined;
  }

  if (trimmed.includes(",")) {
    throw new ClientRequestError("invalid range", 400);
  }

  const match = SINGLE_BYTE_RANGE_RE.exec(trimmed);
  if (!match) {
    throw new ClientRequestError("invalid range", 400);
  }

  const start = Number(match[1]);
  const endPart = match[2];
  if (!Number.isInteger(start) || start < 0) {
    throw new ClientRequestError("invalid range", 400);
  }

  if (endPart !== "") {
    const end = Number(endPart);
    if (!Number.isInteger(end) || end < start) {
      throw new ClientRequestError("invalid range", 400);
    }
  }

  return trimmed;
}
