import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { toAvatarError, type AvatarError } from "../core/errors.js";
import { createAvatar, type AvatarSource, type CreateAvatarOptions, type LiveAvatar } from "../runtime/avatar.js";

export type UseLiveAvatarOptions = Omit<CreateAvatarOptions, "container">;

export interface UseLiveAvatarResult {
  readonly avatar: LiveAvatar | null;
  readonly error: AvatarError | null;
  /** Sets `error` from a failure outside the hook (for example a throwing attachAudio); non-AvatarErrors become INVALID_INPUT. */
  readonly reportError: (cause: unknown) => void;
}

const createFailure = (cause: unknown): AvatarError => toAvatarError(cause, "CREATE_FAILED", "avatar creation failed");

/**
 * Creates an avatar in `ref.current` and returns it once ready.
 * `renderer`, `size` and `avatarBase` changes recreate the avatar; an `avatar` change calls `swapAvatar`.
 * `behavior` and `audioContext` are read at creation only.
 */
export function useLiveAvatar(ref: RefObject<HTMLElement | null>, opts: UseLiveAvatarOptions): UseLiveAvatarResult {
  const [avatar, setAvatar] = useState<LiveAvatar | null>(null);
  const [error, setError] = useState<AvatarError | null>(null);
  const latest = useRef(opts);
  latest.current = opts;
  const applied = useRef<AvatarSource | null>(null);
  const { renderer, size, avatarBase } = opts;

  useEffect(() => {
    const container = ref.current;
    if (!container) return undefined;
    let cancelled = false;
    let created: LiveAvatar | null = null;
    let stopErrors: () => void = () => undefined;
    const initial = latest.current;
    createAvatar({ ...initial, container }).then(
      (next) => {
        if (cancelled) {
          next.destroy();
          return;
        }
        created = next;
        applied.current = initial.avatar;
        stopErrors = next.on("error", setError);
        setError(null);
        setAvatar(next);
      },
      (cause: unknown) => {
        if (!cancelled) setError(createFailure(cause));
      },
    );
    return () => {
      cancelled = true;
      stopErrors();
      created?.destroy();
      setAvatar(null);
    };
  }, [ref, renderer, size, avatarBase]);

  useEffect(() => {
    if (!avatar || applied.current === opts.avatar) return;
    applied.current = opts.avatar;
    avatar.swapAvatar(opts.avatar).then(
      () => setError(null),
      (cause: unknown) => setError(createFailure(cause)),
    );
  }, [avatar, opts.avatar]);

  const reportError = useCallback((cause: unknown) => setError(toAvatarError(cause, "INVALID_INPUT", "avatar input failed")), []);
  return { avatar, error, reportError };
}
