import { compareFileIdentity, type IdentityInput } from "../streams/selection";
import type { Stream } from "../streams/types";

const OPENSUBTITLES_HASH_RX = /^[0-9a-f]{16}$/i;

function positiveBytes(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}

/** The addon's OpenSubtitles hash and the played file's size; a hash is kept only with its own size. */
export function playbackFileHints(
  stream: Pick<Stream, "fileIdx" | "behaviorHints">,
  resolved: {
    filesize?: number | null;
    fileIdx?: number | null;
    fileIdentity?: IdentityInput | null;
  },
): { videoHash: string | null; videoSize: number | null } {
  const declaredSize = positiveBytes(stream.behaviorHints?.videoSize);
  const resolvedSize =
    positiveBytes(resolved.filesize) ?? positiveBytes(resolved.fileIdentity?.sizeBytes);
  const rawHash = stream.behaviorHints?.videoHash;
  const hash = typeof rawHash === "string" && OPENSUBTITLES_HASH_RX.test(rawHash) ? rawHash : null;
  const index = resolved.fileIdentity?.fileIdx ?? resolved.fileIdx;
  const sameFile =
    declaredSize != null &&
    (resolvedSize == null || resolvedSize === declaredSize) &&
    (index == null || stream.fileIdx == null || index === stream.fileIdx) &&
    compareFileIdentity(
      { name: stream.behaviorHints?.filename ?? stream.behaviorHints?.fileName },
      resolved.fileIdentity ?? undefined,
    ) !== "mismatch";
  return {
    videoHash: hash && sameFile ? hash : null,
    videoSize: resolvedSize ?? declaredSize,
  };
}

/** The file details a subtitle search sends: a computed hash with its size, else the source's own. */
export function subtitleFileQuery(
  streamRef: { videoHash?: string | null; videoSize?: number | null } | null | undefined,
  computed?: { videoHash?: string; videoSize?: number } | null,
): { videoHash?: string; videoSize?: number } {
  if (computed?.videoHash) return { videoHash: computed.videoHash, videoSize: computed.videoSize };
  return {
    videoHash: streamRef?.videoHash ?? undefined,
    videoSize: streamRef?.videoSize ?? undefined,
  };
}
