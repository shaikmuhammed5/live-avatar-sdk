const FRAME_RATE = 30;
const MIME_TYPES = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];

export interface Recording {
  /** Stops the recorder and resolves with the finished webm. */
  stop(): Promise<Blob>;
}

/**
 * Records `canvas` at 30 fps together with every audio node in `sources`, mixed through one
 * MediaStreamAudioDestinationNode. The sources stay connected to whatever else they feed.
 */
export function startRecording(canvas: HTMLCanvasElement, ctx: AudioContext, sources: readonly AudioNode[]): Recording {
  const mix = ctx.createMediaStreamDestination();
  // A silent constant source keeps audio frames flowing; with no live input the muxer waits forever and the webm stays empty.
  const keepAlive = ctx.createConstantSource();
  keepAlive.offset.value = 0;
  keepAlive.connect(mix);
  keepAlive.start();
  sources.forEach((node) => node.connect(mix));
  const stream = new MediaStream([...canvas.captureStream(FRAME_RATE).getVideoTracks(), ...mix.stream.getAudioTracks()]);
  const mimeType = MIME_TYPES.find((type) => MediaRecorder.isTypeSupported(type)) ?? "";
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
  const chunks: Blob[] = [];
  recorder.addEventListener("dataavailable", (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  });
  recorder.start();
  return {
    stop: () =>
      new Promise<Blob>((resolve) => {
        recorder.addEventListener(
          "stop",
          () => {
            keepAlive.stop();
            sources.forEach((node) => node.disconnect(mix));
            stream.getTracks().forEach((track) => track.stop());
            resolve(new Blob(chunks, { type: recorder.mimeType || "video/webm" }));
          },
          { once: true },
        );
        recorder.stop();
      }),
  };
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
