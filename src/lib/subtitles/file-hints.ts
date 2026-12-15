const OPENSUBTITLES_HASH_RX = /^[0-9a-f]{16}$/i;

function positiveBytes(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}

/** The addon's OpenSubtitles hash and the played file's size; a hash is kept only with its own size. */
export function playbackFileHints(
  stream: { behaviorHints?: { videoHash?: unknown; videoSize?: unknown } | null },
  resolved: { filesize?: number | null; fileIdentity?: { sizeBytes?: number | null } | null },
): { videoHash: string | null; videoSize: number | null } {
  const declaredSize = positiveBytes(stream.behaviorHints?.videoSize);
  const resolvedSize =
    positiveBytes(resolved.filesize) ?? positiveBytes(resolved.fileIdentity?.sizeBytes);
  const rawHash = stream.behaviorHints?.videoHash;
  const hash = typeof rawHash === "string" && OPENSUBTITLES_HASH_RX.test(rawHash) ? rawHash : null;
  const sameFile = declaredSize != null && (resolvedSize == null || resolvedSize === declaredSize);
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
