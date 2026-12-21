import assert from "node:assert/strict";
import test from "node:test";
import { androidRelease } from "../src/lib/updater/android-release.ts";

const digest = "sha256:" + "a".repeat(64);
function release(...names: string[]) {
  return {
    tag_name: "v1.10.0",
    draft: false,
    prerelease: false,
    assets: names.map((name) => ({ name, digest, size: 1000 })),
  };
}
const tv = "Harbor-1.10.0-tv-arm64.apk";
const phone = "Harbor-1.10.0-phone-arm64.apk";

test("Android updates stay on the installed form factor and ABI", () => {
  const data = release(tv, phone);
  assert.equal(androidRelease(data, "1.9.0", true, "arm64")?.url.split("/").pop(), tv);
  assert.equal(androidRelease(data, "1.9.0", false, "arm64")?.url.split("/").pop(), phone);
  assert.equal(androidRelease(data, "1.9.0", false, "x86_64"), null);
  assert.equal(androidRelease(release(tv), "1.9.0", false, "arm64"), null);
});
test("Android ignores debug, malformed, unverified and older assets", () => {
  const data = release(phone);
  for (const bad of [
    release("Harbor-1.10.0-phone-arm64-debug.apk"),
    { ...data, draft: true },
    { ...data, prerelease: true },
    { ...data, tag_name: "v1.10.0/other" },
    { ...data, assets: [{ name: phone, size: 1 }] },
  ])
    assert.equal(androidRelease(bad, "1.9.9", false, "arm64"), null);
  for (const installed of ["1.10.0", "2.0.0"])
    assert.equal(androidRelease(data, installed, false, "arm64"), null);
});
