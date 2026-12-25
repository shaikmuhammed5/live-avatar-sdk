let sharedContext: AudioContext | undefined;

export function getSharedAudioContext(override?: AudioContext): AudioContext {
  if (override) return override;
  if (!sharedContext || sharedContext.state === "closed") sharedContext = new AudioContext();
  return sharedContext;
}

const GESTURE_EVENTS = ["pointerdown", "keydown"] as const;

export function onFirstGestureResume(ctx: AudioContext): () => void {
  const unsubscribe = (): void => {
    for (const name of GESTURE_EVENTS) window.removeEventListener(name, onGesture, true);
  };
  function onGesture(): void {
    if (ctx.state !== "suspended") {
      unsubscribe();
      return;
    }
    // A rejected resume keeps the listeners so the next gesture retries.
    ctx.resume().then(unsubscribe, () => undefined);
  }
  for (const name of GESTURE_EVENTS) window.addEventListener(name, onGesture, true);
  return unsubscribe;
}
