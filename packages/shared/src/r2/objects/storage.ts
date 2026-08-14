import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";

import { r2Bucket } from "../../env";
import {
  VIDEO_CONTENT_TYPE,
  assertR2Credentials,
  getR2Client,
  objectUrl,
} from "../client/client";
import { logger } from "../logging";

export type StoredObject = {
  key: string;
  url: string;
};

type PutBody = Buffer | Uint8Array | Readable | ReadableStream;

export async function putObject(
  key: string,
  body: PutBody,
  contentType: string = VIDEO_CONTENT_TYPE,
): Promise<StoredObject> {
  assertR2Credentials();
  // Multipart upload handles Node streams whose total length is unknown.
  // PutObject would make R2 reject those requests with MissingContentLength.
  await new Upload({
    client: getR2Client(),
    params: {
      Bucket: r2Bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
    },
    partSize: 8 * 1024 * 1024,
    queueSize: 4,
    leavePartsOnError: false,
  }).done();
  return { key, url: objectUrl(key) };
}

export async function getObject(
  key: string,
  options: { range?: string | null } = {},
): Promise<{
  body: Readable;
  contentType?: string;
  contentLength?: number;
  contentRange?: string;
} | null> {
  assertR2Credentials();
  try {
    const response = await getR2Client().send(
      new GetObjectCommand({
        Bucket: r2Bucket,
        Key: key,
        ...(options.range ? { Range: options.range } : {}),
      }),
    );
    if (!(response.Body instanceof Readable)) {
      return null;
    }
    return {
      body: response.Body,
      contentType: response.ContentType,
      contentLength:
        typeof response.ContentLength === "number"
          ? response.ContentLength
          : undefined,
      contentRange: response.ContentRange,
    };
  } catch (error) {
    if (isNotFound(error)) {
      return null;
    }
    throw error;
  }
}

export async function getObjectBytes(key: string): Promise<Buffer | null> {
  const object = await getObject(key);
  if (!object) {
    return null;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of object.body) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

/** Stream an R2 object through SHA-256 without buffering the full payload. */
export async function hashObjectSha256(key: string): Promise<string | null> {
  const object = await getObject(key);
  if (!object) {
    return null;
  }
  const hash = createHash("sha256");
  for await (const chunk of object.body) {
    hash.update(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return hash.digest("hex");
}

export async function headObject(key: string): Promise<boolean> {
  assertR2Credentials();
  try {
    await getR2Client().send(
      new HeadObjectCommand({
        Bucket: r2Bucket,
        Key: key,
      }),
    );
    return true;
  } catch (error) {
    if (isNotFound(error)) {
      return false;
    }
    throw error;
  }
}

export async function copyObject(
  fromKey: string,
  toKey: string,
  contentType: string = VIDEO_CONTENT_TYPE,
): Promise<StoredObject> {
  assertR2Credentials();
  await getR2Client().send(
    new CopyObjectCommand({
      Bucket: r2Bucket,
      CopySource: `${r2Bucket}/${fromKey}`,
      Key: toKey,
      ContentType: contentType,
      MetadataDirective: "REPLACE",
    }),
  );
  return { key: toKey, url: objectUrl(toKey) };
}

/** Best-effort delete — logs and swallows storage errors. */
export async function deleteObject(key: string): Promise<void> {
  try {
    await deleteObjectStrict(key);
  } catch (error) {
    logger.error({ err: error, key }, "deleteObject failed");
  }
}

export async function deleteObjectStrict(key: string): Promise<void> {
  assertR2Credentials();
  await getR2Client().send(
    new DeleteObjectCommand({
      Bucket: r2Bucket,
      Key: key,
    }),
  );
}

export async function createPresignedPutUrl(
  key: string,
  options: { expiresIn?: number; contentType?: string } = {},
): Promise<string> {
  assertR2Credentials();
  return getSignedUrl(
    getR2Client(),
    new PutObjectCommand({
      Bucket: r2Bucket,
      Key: key,
      ContentType: options.contentType ?? VIDEO_CONTENT_TYPE,
    }),
    { expiresIn: options.expiresIn ?? 3600 },
  );
}

export async function createPresignedGetUrl(
  key: string,
  options: { expiresIn?: number } = {},
): Promise<string> {
  assertR2Credentials();
  return getSignedUrl(
    getR2Client(),
    new GetObjectCommand({
      Bucket: r2Bucket,
      Key: key,
    }),
    { expiresIn: options.expiresIn ?? 3600 },
  );
}

function isNotFound(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const name = "name" in error ? String(error.name) : "";
  const status =
    "$metadata" in error &&
    error.$metadata &&
    typeof error.$metadata === "object" &&
    "httpStatusCode" in error.$metadata
      ? Number(error.$metadata.httpStatusCode)
      : undefined;
  return name === "NotFound" || name === "NoSuchKey" || status === 404;
}
