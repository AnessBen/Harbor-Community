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

const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
Object.assign(globalThis, {
  fetch: async (url: string, init: RequestInit = {}) => {
    requests.push({ url: String(url), body: init.body ? JSON.parse(String(init.body)) : {} });
    return new Response(JSON.stringify({ ok: true, accepted: true }), { status: 200 });
  },
});

test("scrubber redacts every vector from src-tauri/src/log_privacy.rs", async () => {
  const { scrubText } = await import("../src/lib/diagnostics/scrub");
  for (const input of [
    "Opening https://cdn.torbox.app/download/short-key/file.mkv?token=other-key",
    "https://api.torbox.app/v1/api/torrents/requestdl?token=short&file_id=1",
    "https://user:pass@host.example:8443/d/short/file.mkv#secret",
    "https://real-debrid.example/d/short/file.mkv",
    "https://host.example/%73ecret/file.mkv?api_key=short",
  ]) {
    const out = scrubText(input);
    assert.match(out, /\[REDACTED\]/);
    for (const secret of ["short", "other-key", "user:pass", "%73ecret", "file.mkv"]) {
      assert.ok(!out.includes(secret), out);
    }
  }
  const headers = scrubText(
    "GET /download/short?token=key HTTP/1.1\r\nAuthorization: Bearer tiny\r\nCookie: session=small; other=secret\r\nX-Api-Key: key\r\nHTTP/1.1 403 Forbidden",
  );
  assert.match(headers, /GET \[REDACTED\] HTTP\/1\.1/);
  assert.match(headers, /HTTP\/1\.1 403 Forbidden/);
  for (const secret of ["short", "tiny", "small", "secret", ": key"]) {
    assert.ok(!headers.includes(secret), headers);
  }
  const curl = scrubText(
    [
      "[wall_ms=1794176866229] [curl] trace: > GET /short/key HTTP/1.1",
      "[curl] trace: [HTTP/2] [1] [:path: /short/key]",
      "[curl] trace: < Location: /short/redirect",
      "[curl] trace: > Authorization: Bearer tiny",
      '[curl] trace: * Added cookie sid="small" for domain example.test',
      "[curl] trace: < HTTP/2 206",
      "[curl] trace: > Range: bytes=5199796854-",
      "[curl] trace: < Content-Range: bytes 5199796854-21513062332/21513062333",
    ].join("\n"),
  );
  for (const secret of ["/short", "tiny", "small"]) assert.ok(!curl.includes(secret), curl);
  for (const kept of [
    "wall_ms=1794176866229",
    "HTTP/2 206",
    "Range: bytes=5199796854-",
    "Content-Range: bytes 5199796854-21513062332/21513062333",
  ]) {
    assert.ok(curl.includes(kept), curl);
  }
  assert.equal(scrubText(curl), curl);
  for (const [input, secret] of [
    ["Authorization: Basic dXNlcjpwYXNz", "dXNlcjpwYXNz"],
    ['Authorization: Digest username="u", response="digest-secret"', "digest-secret"],
    ["Authorization:Bearer tight-secret", "tight-secret"],
    ["authorization=bare-secret", "bare-secret"],
    ['{"authorization":"json-secret"}', "json-secret"],
    ["Proxy-Authorization: Basic proxy-secret", "proxy-secret"],
    ["Authorization: 4JmQx2pLw9TzR7bN1cVeK8sD", "4JmQx2pLw9TzR7bN1cVeK8sD"],
  ]) {
    const out = scrubText(input);
    assert.match(out, /\[REDACTED\]/, `${input} -> ${out}`);
    assert.ok(!out.includes(secret), `${input} -> ${out}`);
  }
  assert.equal(
    scrubText("[vo/gpu] Vulkan initialized; dropped frames: 3"),
    "[vo/gpu] Vulkan initialized; dropped frames: 3",
  );
  const ffmpeg = scrubText("[ffmpeg] https://cdn.torbox.app/tiny/file: HTTP error 403");
  assert.ok(ffmpeg.includes("cdn.torbox.app") && ffmpeg.includes("HTTP error 403"), ffmpeg);
  assert.ok(!ffmpeg.includes("tiny"), ffmpeg);
});

test("scrubber removes base64url tokens, emails, user folders and IPs", async () => {
  const { scrubText } = await import("../src/lib/diagnostics/scrub");
  const jwt =
    "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4ifQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";
  const out = scrubText(
    `invalid jwt ${jwt}\ncookie: sid=abcdef1234567890\nmail someone@example.com from C:\\Users\\alice\\AppData at 192.168.1.20`,
  );
  for (const leaked of [
    "eyJzdWIi",
    "adQssw5c",
    "abcdef1234567890",
    "someone@",
    "alice",
    "192.168",
  ]) {
    assert.ok(!out.includes(leaked), `${leaked} leaked: ${out}`);
  }
});

test("scrubber keeps the app's own stack frames readable on every platform", async () => {
  const { scrubText } = await import("../src/lib/diagnostics/scrub");
  for (const frame of [
    "at PlayerView (http://tauri.localhost/assets/player-Dk2Lm.js:12:3456)",
    "at PlayerView (https://tauri.localhost/assets/player-Dk2Lm.js:12:3456)",
    "at PlayerView (tauri://localhost/assets/player-Dk2Lm.js:12:3456)",
    "Source: http://tauri.localhost/assets/index-Ab12Cd.js:3:99",
  ]) {
    assert.equal(scrubText(frame), frame);
  }
  const devFrame = "at PlayerView (http://localhost:1420/src/views/player.tsx:88:7)";
  assert.notEqual(
    scrubText(devFrame),
    devFrame,
    "a local port is not the app unless it is location.origin",
  );
  Object.assign(globalThis, { location: { origin: "http://localhost:1420" } });
  try {
    assert.equal(scrubText(devFrame), devFrame);
  } finally {
    delete (globalThis as { location?: unknown }).location;
  }
  assert.equal(
    scrubText("at useResumeAutosave (http://tauri.localhost/assets/a.js:1:2)"),
    "at useResumeAutosave (http://tauri.localhost/assets/a.js:1:2)",
  );
});

test("scrubber treats Harbor's local servers like any other host", async () => {
  const { scrubText } = await import("../src/lib/diagnostics/scrub");
  for (const [input, secrets] of [
    [
      "http://127.0.0.1:11470/hlsv2/abc/master.m3u8?mediaURL=https%3A%2F%2Fx.download.real-debrid.com%2Fd%2FQWERTYUIOPASDFGH%2Fmovie.mkv&videoCodecs=h264",
      ["QWERTYUIOPASDFGH", "real-debrid", "mediaURL"],
    ],
    ["http://127.0.0.1:8898/login?code=AQBxyzSECRETCODE12345&state=s1", ["AQBxyz", "state=s1"]],
    ["http://127.0.0.1:11471/?key=supersecretremotekey1", ["supersecretremotekey1"]],
    [
      "http://localhost:32400/library/metadata/1?X-Plex-Token=abcDEF123ghiJKL456",
      ["abcDEF123ghiJKL456"],
    ],
    ["http://admin:hunter2pass@localhost:4567/api/graphql:1:2", ["admin", "hunter2pass"]],
    ["http://tauri.localhost/search?q=my%20private%20search#/x", ["private", "#/x"]],
  ] as const) {
    const out = scrubText(input);
    for (const secret of secrets) assert.ok(!out.includes(secret), `${input} -> ${out}`);
  }
  assert.equal(
    scrubText("http://tauri.localhost/search?q=my%20private%20search#/x"),
    "http://tauri.localhost/search",
  );
  assert.equal(
    scrubText("https://media.example.com:8443"),
    "https://media.example.com:8443/[REDACTED]",
  );
});

test("scrubber covers IPv6, encoded user folders and letter-only tokens", async () => {
  const { scrubText } = await import("../src/lib/diagnostics/scrub");
  for (const [input, secret] of [
    ["connect to [fe80::1c2b:3cff:fe4d:5e6f]:8080", "fe4d"],
    ["peer 2001:db8:85a3::8a2e:370:7334 refused", "8a2e"],
    ["asset://localhost/%2FUsers%2Fameer%2FMovies%2Ffam.mkv", "ameer"],
    ["open C%3A%5CUsers%5Cameer%5CVideos failed", "ameer"],
    ["sess abcdefghijKLMNOPqrstuv_wxyz", "abcdefghijKLMNOPqrstuv"],
    ["Invalid API key 'abcdefghijKLMNOPqrstuv'", "abcdefghijKLMNOPqrstuv"],
    ['invalid key "abcdefghijKLMNOPqrstuv" for addon', "abcdefghijKLMNOPqrstuv"],
    ['{\n  "session": "abcdefghijKLMNOPqrstuv"\n}', "abcdefghijKLMNOPqrstuv"],
    ['["abcdefghijKLMNOPqrstuv"]', "abcdefghijKLMNOPqrstuv"],
    ["rejected abcdefghijKLMNOPqrstuv (401)", "abcdefghijKLMNOPqrstuv"],
    ["user abcdefghijKLMNOPqrstuv@", "abcdefghijKLMNOPqrstuv"],
    ["blob Zm9vYmFyYmF6+cXV4/cXV1eA9Zm9vYmFyYmF6cXV4cXV1eA==", "Zm9vYmFy"],
    ["key k3J+8sQ2/Wm1Zm9vYmFyYmF6cXV4cXV1eA9Zm9vYmFy==", "k3J+8sQ2"],
    [
      "GET https://app.harbor.site/api-proxy/x.strem.fun/eyJhbGciOiJIUzI1NiJ9abc/manifest.json",
      "eyJhbGci",
    ],
  ]) {
    const out = scrubText(input);
    assert.ok(!out.includes(secret), `${input} -> ${out}`);
  }
  for (const kept of [
    "[12:00:01] [vo/gpu] dropped frames: 3",
    "at useResumeAutosave (http://tauri.localhost/assets/a.js:1:2)",
    "    at PlayerViewContainerElement (http://tauri.localhost/assets/a.js:1:2)",
    "TypeError: Cannot read properties of null (reading 'getBoundingClientRect')",
    "Object.handleSubscriptionChanges@tauri://localhost/assets/a.js:4:5",
    "TypeError: Cannot read properties of undefined (reading 'thumbnailOverlayTimeStatusRenderer')",
    "at createSubtitleFpsAvailabilityController (http://tauri.localhost/assets/index-Dk2Lm.js:12:3456)",
  ]) {
    assert.equal(scrubText(kept), kept);
  }
  for (const [input, secret] of [
    ["sess QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVphYmNkZWZn", "QUJDREVGR0hJ"],
    ["note thumbnailOverlayTimeStatusRenderer here", "thumbnailOverlayTimeStatusRenderer"],
  ]) {
    assert.ok(!scrubText(input).includes(secret), `${input} -> ${scrubText(input)}`);
  }
});

test("scrubber finds every IPv6 form with three or more colons", async () => {
  const { scrubText } = await import("../src/lib/diagnostics/scrub");
  for (const [input, expected] of [
    ["http://[::ffff:192.0.2.128]:8080/api", "http://[<ip>]:8080/[REDACTED]"],
    ["connect to [::ffff:c000:280]:8080 failed", "connect to [<ip>]:8080 failed"],
    ["peer 2001:db8:: refused", "peer <ip> refused"],
    ["peer ::1:2:3:4 refused", "peer <ip> refused"],
    ["peer:2001:db8:85a3::8a2e:370:7334 refused", "peer:<ip> refused"],
    ["connect 2001:db8::1: refused", "connect <ip>: refused"],
    ["peer 2001:db8:1:2:3:4:5:6 refused", "peer <ip> refused"],
    ["peer ::2:3:4:5:6:7:8 refused", "peer <ip> refused"],
    ["peer 2001:db8::1:2:3:4:5:6 refused", "peer <ip>:6 refused"],
  ]) {
    assert.equal(scrubText(input), expected);
  }
  for (const kept of [
    "[12:34:56] [harbor::cast] renderer ready",
    "a::b and ::1-like text stays",
    "harbor::add:12:5 and std::fmt::Debug",
    "cast::add::12 done",
    "abc::def::add done",
    "mac aa:bb:cc:dd:ee:ff",
    "took 1:02:03:04",
    "span ab:cd::12345 done",
  ]) {
    assert.equal(scrubText(kept), kept);
  }
});

test("scrubber hides a user folder whose name has spaces", async () => {
  const { scrubText } = await import("../src/lib/diagnostics/scrub");
  for (const [input, expected] of [
    ["open C:\\Users\\John Doe\\AppData\\x.log", "open C:\\Users\\<user>\\AppData\\x.log"],
    ["open /Users/Mary Ann Smith/Movies/a.mkv", "open /Users/<user>/Movies/a.mkv"],
    ["copy C:\\Users\\alex to D:\\backup", "copy C:\\Users\\<user> to D:\\backup"],
    ["from /home/alex and /home/sam", "from /home/<user> and /home/<user>"],
    ["open c:\\users\\Ana Maria de Souza\\x.log", "open c:\\users\\<user>\\x.log"],
    ["open C:\\Users\\John  Doe\\x.log", "open C:\\Users\\<user>\\x.log"],
    ['open "C:\\Users\\John Doe" failed', 'open "C:\\Users\\<user>" failed'],
    ["open 'C:\\Users\\John Doe' failed", "open 'C:\\Users\\<user>' failed"],
    ['user=/home/alex status="ok"', 'user=/home/<user> status="ok"'],
    ['{"msg":"open /home/alex failed"}', '{"msg":"open /home/<user> failed"}'],
    ["path=/home/alex, other=/home/bob", "path=/home/<user> other=/home/<user>"],
    ["path=/home/alex; other=/home/bob", "path=/home/<user> other=/home/<user>"],
    ["read /home/alex: Input/output error", "read /home/<user> Input/output error"],
    ["read /home/alex, see docs/x", "read /home/<user> see docs/x"],
    ["[/home/alex] loading a/b", "[/home/<user> loading a/b"],
    ["open C:\\Users\\Pat O'Brien\\x.log", "open C:\\Users\\<user>\\x.log"],
    ["open C:\\Users\\O'Brien\\x.log", "open C:\\Users\\<user>\\x.log"],
    ["open C:\\Users\\One Two Three Four Five\\x.log", "open C:\\Users\\<user>\\x.log"],
    ['dir=C:\\Users\\alex mode="rw"', 'dir=C:\\Users\\<user> mode="rw"'],
    ["dir=/Users/alex other=/Users/sam", "dir=/Users/<user> other=/Users/<user>"],
    ["copy C:\\Users\\alex from docs/x", "copy C:\\Users\\<user> from docs/x"],
    ["read /home/alex Input/output error", "read /home/<user> Input/output error"],
    ["read /Users/alex: Input/output error", "read /Users/<user> Input/output error"],
    ["[/Users/alex] loading a/b", "[/Users/<user> loading a/b"],
    ["read /Users/alex, see docs/x", "read /Users/<user> see docs/x"],
    ["'/Users/alex' to 'docs/x'", "'/Users/<user>' to 'docs/x'"],
  ]) {
    assert.equal(scrubText(input), expected);
    assert.equal(scrubText(expected), expected);
  }
});

test("scrubber cuts proxied addresses under the app origin however the path is spelled", async () => {
  const { scrubText } = await import("../src/lib/diagnostics/scrub");
  for (const path of [
    "/api-proxy/",
    "//api-proxy/",
    "/API-Proxy/",
    "/%61pi-proxy/",
    "/api-proxy%2F",
    "/%2e%2fapi-proxy/",
    "/foo/%2e%2e%2fapi-proxy/",
    "/%2561pi-proxy/",
    "/api-proxy%5c",
    "/api-proxy;x=1/",
  ]) {
    assert.equal(
      scrubText(`http://tauri.localhost${path}addon.example/secret12345/x`),
      "http://tauri.localhost/[REDACTED]",
      path,
    );
  }
  for (const own of ["/assets/api-proxy-Dk2Lm.js:1:2", "/api-proxy-notes/a.js:1:2"]) {
    assert.equal(scrubText(`http://tauri.localhost${own}`), `http://tauri.localhost${own}`);
  }
});

test("scrubber work grows linearly with input size", async () => {
  const { scrubText } = await import("../src/lib/diagnostics/scrub");
  const line = JSON.stringify({ infoHash: "a".repeat(20) + "0123456789abcdef0123", note: "x." });
  const input = (scale: number) =>
    Array.from({ length: 750 * scale }, () => line).join("\n") +
    "a".repeat(6_250 * scale) +
    "x.".repeat(3_125 * scale);
  // Best of three per size, then compare 8x the input: linear work stays near 8x, quadratic nears 64x.
  const timeOf = (text: string) =>
    Math.min(
      ...[0, 1, 2].map(() => {
        const started = performance.now();
        scrubText(text);
        return performance.now() - started;
      }),
    );
  const small = timeOf(input(1));
  const large = timeOf(input(8));
  assert.ok(input(8).length > 500_000);
  assert.ok(large / Math.max(small, 1) < 24, `8x input took ${(large / small).toFixed(1)}x longer`);
});

test("redaction values include every secret-store string, longest first", async () => {
  const { collectRedactionValues } = await import("../src/lib/diagnostics/collect-runtime");
  const { scrubText } = await import("../src/lib/diagnostics/scrub");
  store.set("harbor.settings-secrets.v1", JSON.stringify({ omdbKey: "a1b2c3d4" }));
  store.set(
    "harbor.iptv.credentials.v1",
    JSON.stringify({ p1: { username: "tvviewer9", server: "http://iptv.example:8080" } }),
  );
  store.set("harbor.prefs", JSON.stringify({ mpvToken: "abcd1234" }));
  store.set("harbor.prefs2", JSON.stringify({ mpvToken: "abcd1234efgh" }));
  const values = collectRedactionValues();
  for (const secret of ["a1b2c3d4", "tvviewer9", "abcd1234", "abcd1234efgh"]) {
    assert.ok(values.includes(secret), `${secret} missing from ${values.join(",")}`);
  }
  assert.ok(!values.includes("http://iptv.example:8080"), "a server URL stays readable for triage");
  for (let i = 1; i < values.length; i += 1) {
    assert.ok(values[i - 1].length >= values[i].length, values.join(","));
  }
  assert.equal(scrubText("x abcd1234efgh y", values), "x [REDACTED] y");
  for (const key of [
    "harbor.settings-secrets.v1",
    "harbor.iptv.credentials.v1",
    "harbor.prefs",
    "harbor.prefs2",
  ]) {
    store.delete(key);
  }
});

test("redaction values include short and all-digit secrets", async () => {
  const { collectRedactionValues } = await import("../src/lib/diagnostics/collect-runtime");
  const secrets = {
    "harbor.plugin.secret.v1.demo.key": "abc1234567",
    "harbor.plugin.secret.v1.demo.pin": "987654321",
    "harbor.lastfm.v1": "1234567890",
  };
  const quoted = "harbor.plugin.secret.v1.demo.quoted";
  for (const [key, value] of Object.entries(secrets)) store.set(key, value);
  store.set(quoted, JSON.stringify("pass word 1"));
  try {
    const values = collectRedactionValues();
    for (const secret of [...Object.values(secrets), "pass word 1"]) {
      assert.ok(values.includes(secret), `${secret} missing from ${values.join(",")}`);
    }
  } finally {
    for (const key of [...Object.keys(secrets), quoted]) store.delete(key);
  }
});

test("error capture costs nothing and the report scrubs once", async () => {
  const bug = await import("../src/lib/bug-report");
  store.set("harbor.debrid", JSON.stringify({ apiKey: "stored-secret-value" }));
  const listeners: Record<string, (e: unknown) => void> = {};
  Object.assign(globalThis, {
    window: {
      addEventListener: (type: string, fn: (e: unknown) => void) => (listeners[type] = fn),
    },
  });
  bug.installBugReportErrorCapture();
  listeners.error({ message: "boom stored-secret-value", filename: "" });
  const recent = bug.getRecentErrors();
  assert.ok(recent.at(-1)?.msg.includes("[REDACTED]"));
  assert.ok(!recent.at(-1)?.msg.includes("stored-secret-value"));
});

test("watch sharing follows only the signed-in owner's profile", async () => {
  const auth = await import("../src/lib/theme-auth");
  const sharing = await import("../src/lib/social/watch-sharing");
  const { reportOwnProfileWrite: reportOwnProfile } =
    await import("../src/lib/social/own-profile-sink");
  assert.equal(sharing.sharesWatchActivity(), false, "signed out shares nothing");
  auth.applyAuthResult({
    token: "t",
    refresh: "r",
    user: { id: "u1", username: "me", handle: "me" },
  });
  assert.equal(sharing.sharesWatchActivity(), false, "unknown state shares nothing");
  reportOwnProfile({ handle: "me", isOwner: false, shareActivity: true });
  assert.equal(sharing.sharesWatchActivity(), false, "not the owner");
  reportOwnProfile({ handle: "someone-else", isOwner: true, shareActivity: true });
  assert.equal(sharing.sharesWatchActivity(), false, "a late reply for another account is ignored");
  reportOwnProfile({ handle: "Me", isOwner: true, shareActivity: true, private: false });
  assert.equal(sharing.sharesWatchActivity(), true);
  reportOwnProfile({ handle: "me", isOwner: true });
  assert.equal(sharing.sharesWatchActivity(), true, "a reply without the field changes nothing");
  reportOwnProfile({ handle: "me", isOwner: true, shareActivity: true, private: true });
  assert.equal(sharing.sharesWatchActivity(), false, "a private profile shares nothing");
  reportOwnProfile({ handle: "me", isOwner: true, shareActivity: true });
  auth.applyAuthResult({
    token: "t2",
    refresh: "r2",
    user: { id: "u2", username: "o", handle: "other" },
  });
  assert.equal(sharing.sharesWatchActivity(), false, "switching account forgets the answer");
});

test("stats and activity uploads wait for sharing", async () => {
  const auth = await import("../src/lib/theme-auth");
  const { reportOwnProfileWrite: reportOwnProfile } =
    await import("../src/lib/social/own-profile-sink");
  const { pushStats } = await import("../src/lib/social/stats-sync");
  auth.applyAuthResult({
    token: "t3",
    refresh: "r3",
    user: { id: "u3", username: "s", handle: "s" },
  });
  requests.length = 0;
  await pushStats(10, 2, 3, 4, 500);
  assert.equal(
    requests.filter((r) => r.url.includes("/u/me/stats")).length,
    0,
    "unknown: no upload",
  );
  reportOwnProfile({ handle: "s", isOwner: true, shareActivity: false });
  await pushStats(10, 2, 3, 4, 500);
  assert.equal(requests.filter((r) => r.url.includes("/u/me/stats")).length, 0, "off: no upload");
  reportOwnProfile({ handle: "s", isOwner: true, shareActivity: true });
  await pushStats(10, 2, 3, 4, 500);
  assert.equal(requests.filter((r) => r.url.includes("/u/me/stats")).length, 1, "on: one upload");
});

function deferredProfiles() {
  const pending: Array<{ url: string; resolve: (body: unknown) => void }> = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((url: string) => {
    if (!String(url).includes("/social/u/")) return realFetch(url);
    return new Promise<Response>((resolve) =>
      pending.push({
        url: String(url),
        resolve: (body) => resolve(new Response(JSON.stringify(body), { status: 200 })),
      }),
    );
  }) as typeof fetch;
  const settle = async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { pending, settle, restore: () => void (globalThis.fetch = realFetch) };
}

test("switching account during a sharing read starts a read for the new account", async () => {
  const auth = await import("../src/lib/theme-auth");
  const sharing = await import("../src/lib/social/watch-sharing");
  const net = deferredProfiles();
  try {
    auth.applyAuthResult({
      token: "ta",
      refresh: "ra",
      user: { id: "ua", username: "a", handle: "alice" },
    });
    const first = sharing.refreshOwnSharing();
    await net.settle();
    auth.applyAuthResult({
      token: "tb",
      refresh: "rb",
      user: { id: "ub", username: "b", handle: "bob" },
    });
    const second = sharing.refreshOwnSharing();
    assert.notEqual(second, first, "bob must not reuse alice's read");
    await net.settle();
    assert.deepEqual(
      net.pending.map((p) => p.url.split("/u/")[1]),
      ["alice", "bob"],
    );
    net.pending[0].resolve({ handle: "alice", isOwner: true, shareActivity: true });
    net.pending[1].resolve({ handle: "bob", isOwner: true, shareActivity: true });
    await Promise.all([first, second]);
    assert.equal(sharing.sharesWatchActivity(), true, "bob's own answer applies");
  } finally {
    net.restore();
  }
});

test("a read sent before a sharing write cannot undo it", async () => {
  const auth = await import("../src/lib/theme-auth");
  const sharing = await import("../src/lib/social/watch-sharing");
  const { reportOwnProfileWrite } = await import("../src/lib/social/own-profile-sink");
  const net = deferredProfiles();
  try {
    auth.applyAuthResult({
      token: "tc",
      refresh: "rc",
      user: { id: "uc", username: "c", handle: "carol" },
    });
    reportOwnProfileWrite({ handle: "carol", isOwner: true, shareActivity: true });
    const read = sharing.refreshOwnSharing();
    await net.settle();
    reportOwnProfileWrite({ handle: "carol", isOwner: true, shareActivity: false });
    assert.equal(sharing.sharesWatchActivity(), false, "after the PATCH reply");
    net.pending.at(-1)!.resolve({ handle: "carol", isOwner: true, shareActivity: true });
    await read;
    assert.equal(sharing.sharesWatchActivity(), false, "the older read lands and is dropped");
    const next = sharing.refreshOwnSharing();
    await net.settle();
    reportOwnProfileWrite({ handle: "someone-else", isOwner: true, shareActivity: false });
    net.pending.at(-1)!.resolve({ handle: "carol", isOwner: true, shareActivity: true });
    await next;
    assert.equal(
      sharing.sharesWatchActivity(),
      true,
      "another account's write does not drop carol's read",
    );
  } finally {
    net.restore();
  }
});

test("a write reply without sharing fields does not drop the read that has them", async () => {
  const auth = await import("../src/lib/theme-auth");
  const sharing = await import("../src/lib/social/watch-sharing");
  const { reportOwnProfileWrite } = await import("../src/lib/social/own-profile-sink");
  const net = deferredProfiles();
  try {
    auth.applyAuthResult({
      token: "td",
      refresh: "rd",
      user: { id: "ud", username: "d", handle: "dave" },
    });
    const read = sharing.refreshOwnSharing();
    await net.settle();
    reportOwnProfileWrite({ handle: "dave", isOwner: true });
    net.pending.at(-1)!.resolve({ handle: "dave", isOwner: true, shareActivity: true });
    await read;
    assert.equal(sharing.sharesWatchActivity(), true);
  } finally {
    net.restore();
  }
});

test("the live-watching switch shows the stored setting and follows saved sharing, not the form", async () => {
  const { liveSwitchState } = await import("../src/lib/social/watch-sharing");
  assert.deepEqual(liveSwitchState(true, false, false, false), {
    on: true,
    enabled: false,
    hint: "needsSharing",
  });
  assert.deepEqual(
    liveSwitchState(false, false, true, false),
    { on: false, enabled: false, hint: "save" },
    "turning sharing on in the form does not unlock the switch before Save",
  );
  assert.deepEqual(
    liveSwitchState(true, true, false, true),
    { on: true, enabled: true, hint: "save" },
    "turning sharing off in the form keeps showing what is still published",
  );
  assert.deepEqual(liveSwitchState(true, true, true, true), {
    on: true,
    enabled: true,
    hint: null,
  });
});

test("crowd sync reports leave out the IMDb id and audio fingerprint", async () => {
  const { reportVerifiedSync } = await import("../src/lib/subtitles/autosync/crowd-db");
  const cues = Array.from({ length: 12 }, (_, i) => [i * 5, i * 5 + 2] as [number, number]);
  const ctx = {
    cues,
    durationSec: 3600,
    moviehash: "0123456789abcdef",
    meta: { imdbId: "tt0111161" },
  };
  requests.length = 0;
  const ok = await reportVerifiedSync(
    ctx as Parameters<typeof reportVerifiedSync>[0],
    { kind: "affine", offsetSec: 1.5, ratio: 1 },
    0.95,
    { baseUrl: "https://sync.example" },
  );
  assert.equal(ok, true);
  const sent = requests.at(-1)?.body ?? {};
  assert.equal(sent.imdbId, undefined);
  assert.equal(sent.chromaprint, undefined);
  assert.equal(sent.moviehash, "0123456789abcdef", "the file hash still identifies the release");
});
