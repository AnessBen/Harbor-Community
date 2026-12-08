import assert from "node:assert/strict";
import test from "node:test";

const store = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    get length() {
      return store.size;
    },
    key: (i: number) => [...store.keys()][i] ?? null,
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
  },
});

test("client scrubber removes URLs, credentials, emails, user paths and IPs", async () => {
  const { scrubClient } = await import("../src/lib/diagnostics/collect-runtime");
  const out = scrubClient(
    [
      "GET https://debrid.example/dl/abc123SECRETPATH?token=zzz failed",
      "authorization: Bearer abcdefghijklmnopqrstuvwxyz",
      "refresh_token=r3fr3shValue api_key: k3yValue",
      "mail me at someone@example.com from C:\\Users\\alice\\AppData",
      "peer 192.168.1.20 dropped",
    ].join("\n"),
  );
  for (const leaked of [
    "SECRETPATH",
    "zzz",
    "abcdefghijklmnop",
    "r3fr3sh",
    "k3yValue",
    "someone@",
    "alice",
    "192.168",
  ]) {
    assert.ok(!out.includes(leaked), `${leaked} leaked: ${out}`);
  }
  assert.match(out, /https:\/\/debrid\.example\/\[REDACTED\]/, "the host stays for triage");
  assert.match(out, /<email>/);
  assert.match(out, /<ip>/);
});

test("watch activity is shared only after the owner's profile reports sharing on and public", async () => {
  const auth = await import("../src/lib/theme-auth");
  const sharing = await import("../src/lib/social/watch-sharing");
  assert.equal(sharing.sharesWatchActivity(), false, "signed out shares nothing");
  auth.applyAuthResult({
    token: "t",
    refresh: "r",
    user: { id: "u1", username: "me", handle: "me" },
  });
  assert.equal(sharing.sharesWatchActivity(), false, "unknown state shares nothing");
  sharing.recordOwnSharing({ isOwner: false, shareActivity: true });
  assert.equal(sharing.sharesWatchActivity(), false, "another user's profile is ignored");
  sharing.recordOwnSharing({ isOwner: true, shareActivity: true, private: false });
  assert.equal(sharing.sharesWatchActivity(), true);
  sharing.recordOwnSharing({ isOwner: true, shareActivity: true, private: true });
  assert.equal(sharing.sharesWatchActivity(), false, "a private profile shares nothing");
  sharing.recordOwnSharing({ isOwner: true, shareActivity: true });
  auth.applyAuthResult({
    token: "t2",
    refresh: "r2",
    user: { id: "u2", username: "other", handle: "other" },
  });
  assert.equal(
    sharing.sharesWatchActivity(),
    false,
    "switching account forgets the previous answer",
  );
});

test("crowd sync reports carry no title identifiers", async () => {
  const sent: Array<Record<string, unknown>> = [];
  Object.assign(globalThis, {
    fetch: async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ accepted: true }), { status: 200 });
    },
  });
  const { reportVerifiedSync } = await import("../src/lib/subtitles/autosync/crowd-db");
  const cues = Array.from({ length: 12 }, (_, i) => [i * 5, i * 5 + 2] as [number, number]);
  const ctx = {
    cues,
    durationSec: 3600,
    moviehash: "0123456789abcdef",
    meta: { imdbId: "tt0111161" },
  };
  const ok = await reportVerifiedSync(
    ctx as never,
    { kind: "affine", offsetSec: 1.5, ratio: 1 },
    0.95,
    { baseUrl: "https://sync.example" },
    { subFileHash: "a".repeat(32), chromaprint: "AQAAfingerprint" } as never,
  );
  assert.equal(ok, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].imdbId, undefined);
  assert.equal(sent[0].chromaprint, undefined);
  assert.equal(sent[0].moviehash, "0123456789abcdef");
  assert.equal(typeof sent[0].subTimelineHash, "string");
});
