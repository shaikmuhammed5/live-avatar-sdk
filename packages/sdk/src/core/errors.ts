export type AvatarErrorCode =
  | "INVALID_MANIFEST"
  | "UNSUPPORTED_VERSION"
  | "IMAGE_LOAD_FAILED"
  | "NO_RENDERER"
  | "INVALID_INPUT"
  | "DETECTION_FAILED"
  | "FRAME_FAILED"
  | "CREATE_FAILED";

export class AvatarError extends Error {
  readonly code: AvatarErrorCode;

  constructor(code: AvatarErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "AvatarError";
    this.code = code;
  }
}

/** Passes an AvatarError through; wraps anything else as `code` with the original as `cause`. */
export function toAvatarError(cause: unknown, code: AvatarErrorCode, message: string): AvatarError {
  return cause instanceof AvatarError ? cause : new AvatarError(code, message, { cause });
}
