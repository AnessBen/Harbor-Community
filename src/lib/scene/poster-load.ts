export type PosterMessage = { id: number } & (
  | { action: "fetch"; src: string }
  | { action: "cancel" | "decode" }
);
export type PosterReply = { id: number; bitmap: ImageBitmap | null };

export function loadPoster(
  src: string,
  decode: (blob: Blob) => Promise<ImageBitmap>,
  load: typeof fetch,
) {
  const controller = new AbortController();
  const { signal } = controller;
  const bytes = load
    .call(globalThis, src, { credentials: "omit", referrerPolicy: "no-referrer", signal })
    .then((reply) => (reply.ok ? reply.blob() : null))
    .catch(() => null);
  let held: ImageBitmap | undefined;
  let pending: Promise<ImageBitmap | null> | undefined;
  async function readBitmap() {
    const blob = await bytes;
    if (!blob || signal.aborted) return null;
    try {
      const result = await decode.call(globalThis, blob);
      if (signal.aborted) {
        result.close();
        return null;
      }
      held = result;
      return result;
    } catch {
      return null;
    }
  }
  return {
    src,
    bitmap() {
      return (pending ??= readBitmap());
    },
    cancel() {
      controller.abort();
      pending = undefined;
      held?.close();
      held = undefined;
    },
  };
}
