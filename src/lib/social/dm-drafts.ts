// Unsent message text per conversation, so closing or minimizing Messages does not throw it away.
// Held in memory only: it is gone when Harbor closes or the account changes.
const drafts = new Map<string, string>();

export function dmDraft(conversationId: string): string {
  return drafts.get(conversationId) ?? "";
}

export function rememberDmDraft(conversationId: string, text: string): void {
  if (text) drafts.set(conversationId, text);
  else drafts.delete(conversationId);
}

export function clearDmDrafts(): void {
  drafts.clear();
}
