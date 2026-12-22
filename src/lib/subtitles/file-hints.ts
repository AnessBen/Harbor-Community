const OPENSUBTITLES_HASH_RX = /^[0-9a-f]{16}$/i;

function positiveBytes(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}

/** The addon's OpenSubtitles hash and the played file's size; a hash is kept only with its own size. */
export function playbackFileHints(
  stream: {
    behaviorHints?: {
      videoHash?: unknown;
      videoSize?: unknown;
      videoSizeRounded?: unknown;
      filename?: unknown;
      filenameBuilt?: unknown;
    } | null;
  },
  resolved: {
    filename?: string | null;
    filesize?: number | null;
    fileIdentity?: { sizeBytes?: number | null } | null;
  },
): { videoHash: string | null; videoSize: number | null; filenameBuilt?: true } {
  const hints = stream.behaviorHints;
  const hintedSize = positiveBytes(hints?.videoSize);
  const roundedSize = hints?.videoSizeRounded === true ? hintedSize : null;
  const declaredSize = roundedSize == null ? hintedSize : null;
  const linkSize = positiveBytes(resolved.filesize);
  // A direct link repeats the declared size, so a rounded one comes back as the link's.
  const exactLinkSize = linkSize != null && linkSize === roundedSize ? null : linkSize;
  const resolvedSize = exactLinkSize ?? positiveBytes(resolved.fileIdentity?.sizeBytes);
  const rawHash = hints?.videoHash;
  const hash = typeof rawHash === "string" && OPENSUBTITLES_HASH_RX.test(rawHash) ? rawHash : null;
  const sameFile = declaredSize != null && (resolvedSize == null || resolvedSize === declaredSize);
  const filenameBuilt =
    hints?.filenameBuilt === true &&
    (resolved.filename == null || resolved.filename === hints.filename);
  return {
    videoHash: hash && sameFile ? hash : null,
    videoSize: resolvedSize ?? declaredSize,
    ...(filenameBuilt ? { filenameBuilt } : {}),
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
