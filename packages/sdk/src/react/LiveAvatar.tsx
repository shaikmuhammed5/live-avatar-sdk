import { useEffect, useRef, type ReactElement, type RefObject } from "react";
import type { AvatarError } from "../core/errors.js";
import type { BehaviorOptions } from "../motion/behavior.js";
import type { AvatarSource, LiveAvatar as LiveAvatarHandle } from "../runtime/avatar.js";
import type { AudioClock, VisemeTimeline } from "../visemes/types.js";
import { useLiveAvatar } from "./useLiveAvatar.js";

export interface LiveAvatarProps {
  /**
   * A built-in avatar id such as "real-as-f-4", a manifest URL, a manifest object, or a bundle.
   * Compared by identity (strings by value, objects by reference); a change swaps the avatar without remounting.
   */
  readonly avatar: AvatarSource;
  /** Where built-in avatar ids load from; defaults to the CDN. A change recreates the avatar. */
  readonly avatarBase?: string;
  readonly audio?: RefObject<HTMLMediaElement | null> | MediaStream | null;
  readonly mic?: MediaStream | null;
  /** Changing it from a timeline to null or undefined calls clearVisemes. */
  readonly visemes?: VisemeTimeline | null;
  /** Used with `visemes`; read when `visemes` is applied, so changing only `clock` does nothing. */
  readonly clock?: AudioClock;
  /** A change recreates the avatar. */
  readonly renderer?: "auto" | "webgl" | "canvas2d";
  /** A change recreates the avatar. */
  readonly size?: number;
  /** Read at creation only. */
  readonly behavior?: Partial<BehaviorOptions>;
  readonly onReady?: (avatar: LiveAvatarHandle) => void;
  readonly onError?: (error: AvatarError) => void;
  readonly className?: string;
}

/** Effects must not throw (that would unmount the tree), so input failures go to onError. */
function guard(report: (cause: unknown) => void, fn: () => unknown): void {
  try {
    fn();
  } catch (cause) {
    report(cause);
  }
}

const isRef = (audio: NonNullable<LiveAvatarProps["audio"]>): audio is RefObject<HTMLMediaElement | null> =>
  "current" in audio;

export function LiveAvatar(props: LiveAvatarProps): ReactElement {
  const { audio, mic, visemes, clock, onReady, onError, className } = props;
  const ref = useRef<HTMLDivElement>(null);
  const hadVisemes = useRef(false);
  const { avatar, error, reportError } = useLiveAvatar(ref, {
    avatar: props.avatar,
    renderer: props.renderer,
    size: props.size,
    avatarBase: props.avatarBase,
    behavior: props.behavior,
  });

  useEffect(() => {
    if (avatar) onReady?.(avatar);
  }, [avatar]);

  useEffect(() => {
    if (error) onError?.(error);
  }, [error]);

  useEffect(() => {
    const source = audio && (isRef(audio) ? audio.current : audio);
    guard(reportError, () => avatar && source && avatar.attachAudio(source));
  }, [avatar, audio]);

  useEffect(() => {
    guard(reportError, () => avatar && mic && avatar.attachMicrophone(mic));
  }, [avatar, mic]);

  useEffect(() => {
    if (!avatar) return;
    guard(reportError, () => {
      if (visemes) avatar.setVisemes(visemes, clock);
      else if (hadVisemes.current) avatar.clearVisemes();
      hadVisemes.current = Boolean(visemes);
    });
  }, [avatar, visemes]);

  return <div ref={ref} className={className} />;
}
