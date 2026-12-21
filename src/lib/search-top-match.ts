import type { Addon } from "./addons";
import type { Meta } from "./cinemeta";
import type { AnimeHit, SearchPerson, SearchResults } from "./search";
import { addonConfigurationKey } from "./addon-configuration-key";
import { metadataAddonKey, orderedMetadataAddons } from "./metadata-addons";
import { normalizeSearchQuery } from "./search-query";

// Compare titles without punctuation: "Bleach: Thousand-Year Blood War" and
// "Bleach Thousand Year Blood War" are the same result.
function titleKey(value: string): string {
  if (/^[ -~]*$/.test(value))
    return value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function sameSearchTitle(name: string | null | undefined, query: string): boolean {
  if (!name) return false;
  return titleKey(name) === titleKey(query);
}

export function matchPersonForQuery(
  people: SearchPerson[] | undefined,
  query: string,
  title?: SearchResults["topMatch"],
): SearchPerson | null {
  const person = people?.[0];
  if (!person?.profile) return null;
  const wanted = titleKey(query);
  if (wanted.length < 3) return null;
  const name = titleKey(person.name);
  if (name === wanted) return person;
  if (title?.meta.name && titleKey(title.meta.name) === wanted) return null;
  return name.startsWith(wanted) ? person : null;
}

function animeYear(hit: AnimeHit): number {
  const year = Number(hit.year);
  return Number.isFinite(year) && year > 0 ? year : Number.POSITIVE_INFINITY;
}

export function animeTopMatch(anime: AnimeHit[], query: string): SearchResults["topMatch"] {
  if (!anime.length) return null;
  const wanted = titleKey(query);
  if (!wanted) return null;
  const phrase = wanted.includes(" ");
  let hit: AnimeHit | undefined;
  let contains: AnimeHit | null | undefined;
  for (const candidate of anime) {
    const name = titleKey(candidate.name);
    if (name === wanted) {
      hit = candidate;
      break;
    }
    // Prefer the oldest entry for a franchise prefix. Only a unique
    // multi-word substring can win when there is no prefix.
    if (wanted.length >= 4 && name.startsWith(wanted)) {
      if (!hit || animeYear(candidate) < animeYear(hit)) hit = candidate;
    } else if (!hit && phrase && name.includes(wanted)) {
      contains = contains === undefined ? candidate : null;
    }
  }
  hit ??= contains ?? undefined;
  if (!hit) return null;
  const id = hit.kitsuId
    ? `kitsu:${hit.kitsuId}`
    : hit.malId
      ? `mal:${hit.malId}`
      : hit.anilistId
        ? `anilist:${hit.anilistId}`
        : null;
  if (!id) return null;
  const meta = {
    id,
    type: "anime",
    name: hit.name,
    poster: hit.poster ?? undefined,
    background: hit.background ?? hit.poster ?? undefined,
    description: hit.overview,
    releaseInfo: hit.year ?? undefined,
    imdbRating: hit.score > 0 ? hit.score.toFixed(1) : undefined,
    malId: hit.malId || undefined,
    animeFormat: hit.format ?? undefined,
  } as Meta;
  return {
    kind: "series",
    meta,
    popularity: 0,
    backdrop: hit.background ?? hit.poster ?? undefined,
    overview: hit.overview,
    voteAverage: hit.score > 0 ? hit.score : undefined,
  };
}

export function addonsBeforeTmdb(addons: Addon[], chain: string[]): Addon[] {
  const tmdbAt = chain.indexOf("tmdb");
  if (tmdbAt <= 0) return [];
  const keys = new Set(
    chain
      .slice(0, tmdbAt)
      .filter((id) => id.startsWith("addon:"))
      .map((id) => id.slice("addon:".length)),
  );
  return addons.filter((addon) => keys.has(metadataAddonKey(addon)));
}

export function prioritizedTopMatch({
  chain,
  tmdbTop,
  addonTop,
  earlyAddonTop,
  tmdbEnabled,
}: {
  chain: string[];
  tmdbTop: SearchResults["topMatch"];
  addonTop: SearchResults["topMatch"];
  earlyAddonTop: SearchResults["topMatch"];
  tmdbEnabled: boolean;
}): SearchResults["topMatch"] {
  // The explicit TMDB toggle takes precedence over the metadata source order.
  if (tmdbEnabled && tmdbTop) return tmdbTop;
  if (chain.length === 0) return tmdbEnabled ? (tmdbTop ?? addonTop) : addonTop;
  const tmdbAt = chain.indexOf("tmdb");
  if (tmdbAt < 0) return addonTop;
  return earlyAddonTop ?? (tmdbEnabled ? tmdbTop : null) ?? addonTop;
}

export function addonTopMatch(
  addons: Addon[],
  metas: Meta[],
  query: string,
  order?: string[],
): SearchResults["topMatch"] {
  if (!metas.length) return null;
  const wanted = normalizeSearchQuery(query);
  const originKeys = new Map<string, string | undefined>();
  for (const addon of orderedMetadataAddons(addons, order)) {
    const key = metadataAddonKey(addon);
    let meta: Meta | undefined;
    let best = -1;
    for (const candidate of metas) {
      const { id, name, isCollection, type, addonOrigin: origin } = candidate;
      if (
        !id ||
        !name ||
        isCollection ||
        !origin ||
        (type !== "movie" && type !== "series" && type !== "anime")
      )
        continue;
      let originKey = origin.configurationKey;
      if (originKey == null && origin.base) {
        if (!originKeys.has(origin.base))
          originKeys.set(origin.base, addonConfigurationKey(origin.base));
        originKey = originKeys.get(origin.base);
      }
      if (originKey ? originKey !== key : origin.id !== addon.manifest.id) continue;
      const normalized = normalizeSearchQuery(name);
      const score = normalized === wanted ? 2 : normalized.startsWith(wanted) ? 1 : 0;
      if (score <= best) continue;
      best = score;
      meta = candidate;
      if (score === 2) break;
    }
    if (meta)
      return {
        kind: meta.type === "movie" ? "movie" : "series",
        meta,
        popularity: 0,
        backdrop: meta.background,
        overview: meta.description,
      };
  }
  return null;
}
