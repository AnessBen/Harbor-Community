import { useEffect, useSyncExternalStore } from "react";
import { currentAuthor, subscribeAuthor } from "@/lib/theme-auth";

type SharingFields = { isOwner?: boolean; shareActivity?: boolean; private?: boolean };

// Unknown until the owner's profile is read, and unknown means share nothing.
let known: { authorId: string; shares: boolean } | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const fn of listeners) fn();
}

export function recordOwnSharing(summary: SharingFields | null | undefined): void {
  const authorId = currentAuthor()?.id;
  if (!summary?.isOwner || !authorId) return;
  const shares = summary.shareActivity === true && summary.private !== true;
  if (known?.authorId === authorId && known.shares === shares) return;
  known = { authorId, shares };
  emit();
}

export function sharesWatchActivity(): boolean {
  const authorId = currentAuthor()?.id;
  return !!authorId && known?.authorId === authorId && known.shares;
}

export function subscribeWatchSharing(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useSharesWatchActivity(): boolean {
  const author = useSyncExternalStore(subscribeAuthor, currentAuthor, () => null);
  useEffect(() => {
    if (known && known.authorId !== author?.id) {
      known = null;
      emit();
    }
  }, [author?.id]);
  useEffect(() => {
    if (!author?.handle || known?.authorId === author.id) return;
    const ac = new AbortController();
    void import("@/views/profile/profile-api")
      .then(({ fetchSummary }) => fetchSummary(author.handle!, ac.signal))
      .then(recordOwnSharing)
      .catch(() => {});
    return () => ac.abort();
  }, [author?.id, author?.handle]);
  return useSyncExternalStore(subscribeWatchSharing, sharesWatchActivity, () => false);
}
