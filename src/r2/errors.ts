/** A failed S3 request, carrying the HTTP status and the S3 error code. */
export class R2Error extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string
  ) {
    super(message);
    this.name = "R2Error";
  }
}

export function isPreconditionFailed(err: unknown): boolean {
  return err instanceof R2Error && (err.status === 412 || err.code === "PreconditionFailed");
}

export function isNotFound(err: unknown): boolean {
  return (
    err instanceof R2Error &&
    (err.status === 404 || err.code === "NoSuchKey" || err.code === "NoSuchBucket")
  );
}

export function isAuthError(err: unknown): boolean {
  return err instanceof R2Error && (err.status === 401 || err.status === 403);
}

export function classifyR2Error(err: unknown): string {
  if (!(err instanceof R2Error)) {
    return err instanceof Error ? err.message : String(err);
  }
  switch (err.code) {
    case "SignatureDoesNotMatch":
      return "R2 rejected the request signature — check the Secret Access Key and Region.";
    case "InvalidAccessKeyId":
      return "R2 did not recognize the Access Key ID.";
    case "NoSuchBucket":
      return "Bucket not found — check the bucket name and Account ID.";
    case "AccessDenied":
      return "Access denied — the R2 API token may lack Object Read & Write.";
    case "PreconditionFailed":
      return "Another device changed this object first; it will be retried.";
    default:
      return err.message;
  }
}
