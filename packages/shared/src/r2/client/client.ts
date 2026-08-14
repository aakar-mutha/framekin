import { S3Client } from "@aws-sdk/client-s3";
import { NodeHttpHandler } from "@smithy/node-http-handler";
import { Agent as HttpAgent } from "node:http";
import { Agent as HttpsAgent } from "node:https";

import {
  r2AccessKeyId,
  r2Bucket,
  r2Endpoint,
  r2SecretAccessKey,
} from "../../env";

/** Parallel match loads many frames; default SDK pool (50) queues thousands of GETs. */
const R2_MAX_SOCKETS = 128;

let client: S3Client | null = null;

/** R2 is private; `blob_pathname` remains the canonical object key. */
export const VIDEO_CONTENT_TYPE = "video/mp4";

export function assertR2Credentials(): void {
  const missing: string[] = [];
  if (!r2Endpoint) {
    missing.push("R2_ENDPOINT");
  }
  if (!r2Bucket) {
    missing.push("R2_BUCKET");
  }
  if (!r2AccessKeyId) {
    missing.push("R2_ACCESS_KEY_ID");
  }
  if (!r2SecretAccessKey) {
    missing.push("R2_SECRET_ACCESS_KEY");
  }

  if (missing.length > 0) {
    throw new Error(
      `Cloudflare R2 credentials missing. Set ${missing.join(", ")}.`,
    );
  }
}

type R2Config = {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
};

function getR2Config(): R2Config {
  const endpoint = r2Endpoint;
  const bucket = r2Bucket;
  const accessKeyId = r2AccessKeyId;
  const secretAccessKey = r2SecretAccessKey;
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    assertR2Credentials();
    throw new Error("Cloudflare R2 credentials missing");
  }
  return { endpoint, bucket, accessKeyId, secretAccessKey };
}

export function getR2Client(): S3Client {
  if (client) {
    return client;
  }

  const config = getR2Config();

  const requestHandler = new NodeHttpHandler({
    connectionTimeout: 30_000,
    requestTimeout: 300_000,
    httpAgent: new HttpAgent({ maxSockets: R2_MAX_SOCKETS, keepAlive: true }),
    httpsAgent: new HttpsAgent({
      maxSockets: R2_MAX_SOCKETS,
      keepAlive: true,
    }),
  });

  client = new S3Client({
    region: "auto",
    endpoint: config.endpoint,
    forcePathStyle: true,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
    requestHandler,
    // AWS SDK v3 default checksums break many S3-compatible stores including R2.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });

  return client;
}

/** Convenience path-style object URL (not publicly readable without signing). */
export function objectUrl(key: string): string {
  const { endpoint, bucket } = getR2Config();
  return `${endpoint.replace(/\/$/, "")}/${bucket}/${key}`;
}

/** Reset cached client (tests). */
export function resetR2Client(): void {
  client = null;
}
