export class ClientRequestError extends Error {
  readonly httpStatus: number;

  constructor(message: string, httpStatus: number) {
    super(message);
    this.name = "ClientRequestError";
    this.httpStatus = httpStatus;
  }
}

export class InvalidStagingPathError extends ClientRequestError {
  constructor(pathname?: string) {
    super(
      pathname
        ? `invalid staging pathname: ${pathname}`
        : "invalid staging pathname",
      400,
    );
    this.name = "InvalidStagingPathError";
  }
}

export class NotMp4FileError extends ClientRequestError {
  constructor(filename: string) {
    super(`${filename} is not an MP4`, 400);
    this.name = "NotMp4FileError";
  }
}

export function isClientRequestError(
  error: unknown,
): error is ClientRequestError {
  return error instanceof ClientRequestError;
}

export class TerminalMediaError extends Error {
  readonly kind = "terminal" as const;

  constructor(message: string) {
    super(message);
    this.name = "TerminalMediaError";
  }
}

export class InfraError extends Error {
  readonly kind = "infra" as const;

  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "InfraError";
  }
}

export function isTerminalMediaError(error: unknown): boolean {
  return error instanceof TerminalMediaError;
}

export function isInfraError(error: unknown): boolean {
  return error instanceof InfraError;
}
