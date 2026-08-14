import type { IncomingMessage } from "node:http";
import type { Readable } from "node:stream";
import type { TransformCallback } from "node:stream";

import { NotMp4FileError } from "@framekin/matching";
import {
  deleteObject,
  putObject,
  VIDEO_CONTENT_TYPE,
} from "@framekin/shared/r2";
import Busboy from "busboy";
import { randomUUID } from "node:crypto";
import { Transform } from "node:stream";

export type StagedFile = {
  filename: string;
  pathname: string;
};

export type StageMultipartResult =
  | { ok: true; files: StagedFile[] }
  | { ok: false; error: string; status: 400 | 500 };

const MAX_CONCURRENT_STAGING_UPLOADS = 3;

function looksLikeMp4(header: Buffer): boolean {
  if (header.length < 8) {
    return false;
  }
  if (header.subarray(4, 8).toString("ascii") === "ftyp") {
    return true;
  }
  return header.subarray(0, 12).includes(Buffer.from("ftyp"));
}

function tempKey(): string {
  return `videos/tmp/${randomUUID()}.mp4`;
}

class StagingInspectTransform extends Transform {
  private header = Buffer.alloc(0);
  private headerChecked = false;
  private rejected = false;

  constructor(
    private readonly onBytes: (n: number) => void,
    private readonly onReject: (message: string) => void,
    private readonly filename: string,
  ) {
    super();
  }

  override _transform(
    chunk: Buffer,
    _encoding: BufferEncoding,
    callback: TransformCallback,
  ): void {
    if (this.rejected) {
      callback();
      return;
    }
    if (this.header.length < 12) {
      this.header = Buffer.concat([
        this.header,
        chunk.subarray(0, 12 - this.header.length),
      ]);
    }
    if (!this.headerChecked && this.header.length >= 8) {
      this.headerChecked = true;
      if (!looksLikeMp4(this.header)) {
        this.rejected = true;
        this.onReject(new NotMp4FileError(this.filename).message);
        this.destroy();
        callback();
        return;
      }
    }

    this.onBytes(chunk.length);
    this.push(chunk);
    callback();
  }
}

class UploadSemaphore {
  private active = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(private readonly max: number) {}

  async acquire(isCancelled: () => boolean): Promise<boolean> {
    if (isCancelled()) {
      return false;
    }
    if (this.active < this.max) {
      this.active += 1;
      return true;
    }
    await new Promise<void>((resolve) => {
      this.waiters.push(resolve);
    });
    if (isCancelled()) {
      return false;
    }
    this.active += 1;
    return true;
  }

  release(): void {
    this.active = Math.max(0, this.active - 1);
    const next = this.waiters.shift();
    next?.();
  }

  drain(): void {
    while (this.waiters.length > 0) {
      this.waiters.shift()?.();
    }
  }
}

export function stageMultipart(
  incoming: IncomingMessage,
  options: {
    maxFiles: number;
    maxFileBytes: number;
    maxUploadBytes: number;
  },
): Promise<StageMultipartResult> {
  const { maxFiles, maxFileBytes, maxUploadBytes } = options;

  return new Promise((resolve) => {
    const contentType = incoming.headers["content-type"];
    if (!contentType?.includes("multipart/form-data")) {
      resolve({
        ok: false,
        error: "multipart/form-data required",
        status: 400,
      });
      return;
    }

    const contentLength = Number(incoming.headers["content-length"] ?? NaN);
    if (Number.isFinite(contentLength) && contentLength > maxUploadBytes) {
      resolve({
        ok: false,
        error: `Upload exceeds ${Math.floor(maxUploadBytes / (1024 * 1024 * 1024))}GB aggregate limit`,
        status: 400,
      });
      return;
    }

    const staged: StagedFile[] = [];
    const uploadedTempPathnames = new Set<string>();
    const uploads: Promise<void>[] = [];
    const slots = new UploadSemaphore(MAX_CONCURRENT_STAGING_UPLOADS);
    let fileCount = 0;
    let aggregateBytes = 0;
    let rejected: string | null = null;
    let settled = false;
    let aborted = false;

    const settle = (result: StageMultipartResult) => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(result);
    };

    const isCancelled = () => Boolean(rejected || aborted);

    const reject = (message: string) => {
      if (!rejected) {
        rejected = message;
        slots.drain();
      }
    };

    const cleanupStaging = async () => {
      await Promise.all(
        [...uploadedTempPathnames].map((pathname) => deleteObject(pathname)),
      );
    };

    let busboy: ReturnType<typeof Busboy>;
    try {
      busboy = Busboy({
        headers: incoming.headers,
        limits: {
          files: maxFiles,
          fileSize: maxFileBytes,
        },
      });
    } catch (error) {
      settle({
        ok: false,
        error:
          error instanceof Error ? error.message : "invalid multipart request",
        status: 400,
      });
      return;
    }

    const onAbort = () => {
      aborted = true;
      reject("upload aborted");
      incoming.unpipe(busboy);
      busboy.destroy();
    };
    incoming.once("aborted", onAbort);

    busboy.on("file", (fieldname, file, info) => {
      if (isCancelled()) {
        file.resume();
        return;
      }
      if (fieldname !== "files") {
        file.resume();
        return;
      }

      fileCount += 1;
      const filename = info.filename || `upload-${fileCount}.mp4`;
      if (!filename.toLowerCase().endsWith(".mp4")) {
        reject(new NotMp4FileError(filename).message);
        file.resume();
        return;
      }

      const pathname = tempKey();
      let truncated = false;

      file.on("limit", () => {
        truncated = true;
        reject(`${filename} exceeds ${maxFileBytes / (1024 * 1024)}MB limit`);
        file.destroy();
      });

      const inspector = new StagingInspectTransform(
        (n) => {
          aggregateBytes += n;
          if (aggregateBytes > maxUploadBytes) {
            reject(
              `Upload exceeds ${Math.floor(maxUploadBytes / (1024 * 1024 * 1024))}GB aggregate limit`,
            );
            file.destroy();
            inspector.destroy();
          }
        },
        (message) => {
          reject(message);
          file.destroy();
        },
        filename,
      );

      uploadedTempPathnames.add(pathname);

      const upload = (async () => {
        const gotSlot = await slots.acquire(isCancelled);
        if (!gotSlot) {
          file.resume();
          return;
        }
        try {
          await putObject(
            pathname,
            file.pipe(inspector) as Readable,
            VIDEO_CONTENT_TYPE,
          );
          if (!truncated && !isCancelled()) {
            staged.push({ filename, pathname });
          }
        } catch {
          // reject already set via stream destroy / abort
        } finally {
          slots.release();
        }
      })();
      uploads.push(upload);
    });

    busboy.on("filesLimit", () => {
      reject(`Too many files (max ${maxFiles})`);
    });

    busboy.on("error", (err: Error) => {
      reject(err.message);
      void cleanupStaging().then(() =>
        settle({ ok: false, error: err.message, status: 400 }),
      );
    });

    busboy.on("finish", async () => {
      incoming.removeListener("aborted", onAbort);
      try {
        await Promise.all(uploads);
        if (isCancelled()) {
          await cleanupStaging();
          settle({
            ok: false,
            error: rejected ?? "upload aborted",
            status: 400,
          });
          return;
        }
        if (staged.length === 0) {
          settle({
            ok: false,
            error: "No files provided",
            status: 400,
          });
          return;
        }
        settle({ ok: true, files: staged });
      } catch (error) {
        await cleanupStaging();
        settle({
          ok: false,
          error:
            error instanceof Error ? error.message : "upload gateway failed",
          status: 500,
        });
      }
    });

    incoming.pipe(busboy);
  });
}
