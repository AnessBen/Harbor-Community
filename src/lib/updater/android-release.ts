import { compareVersions } from "./compare-versions";
import { RELEASES_URL } from "./release-links";

type Asset = { name: string; digest?: string; size: number };
export function androidRelease(
  release: { tag_name: string; draft: boolean; prerelease: boolean; assets: Asset[] },
  installed: string,
  tv: boolean,
  abi: string,
) {
  const tag = release.tag_name;
  if (release.draft || release.prerelease || !/^v?[0-9]+[.][0-9]+[.][0-9]+$/.test(tag)) return null;
  const version = tag.replace(/^v/, "");
  if (compareVersions(version, installed) <= 0) return null;
  const base = "Harbor-" + version + "-" + (tv ? "tv" : "phone");
  for (const suffix of ["-" + abi, "-universal", ""]) {
    const name = base + suffix + ".apk";
    const file = release.assets.find((asset) => asset.name === name);
    if (file && file.size > 0 && file.digest && /^sha256:[a-f0-9]{64}$/.test(file.digest))
      return {
        version,
        url: RELEASES_URL + "/download/" + tag + "/" + name,
        digest: file.digest.slice(7),
      };
  }
  return null;
}
