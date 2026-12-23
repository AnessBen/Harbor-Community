export type OwnProfileFields = {
  handle?: string;
  isOwner?: boolean;
  shareActivity?: boolean;
  private?: boolean;
};

type Sink = (summary: OwnProfileFields) => boolean;
let sink: Sink | null = null;
let writes = 0;

export function foldHandle(handle: string): string {
  return handle
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .trim()
    .toLowerCase();
}

/** Taken before a profile read is sent; a read that started before the latest write is stale. */
export function ownProfileReadStart(): number {
  return writes;
}

/** Profile reads report here without importing the sharing store, which depends on the session layer. */
export function reportOwnProfileRead(summary: OwnProfileFields, startedAt: number): void {
  if (startedAt === writes) sink?.(summary);
}

/** A reply to the user's own write that carries sharing state is the newest state, so their reads in flight are dropped. */
export function reportOwnProfileWrite(summary: OwnProfileFields): void {
  const informative = summary.shareActivity !== undefined || summary.private === true;
  if (sink?.(summary) && informative) writes += 1;
}

export function setOwnProfileSink(next: Sink | null): void {
  sink = next;
}
