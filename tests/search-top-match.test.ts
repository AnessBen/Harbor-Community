// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import {
  animeDuplicateFinder,
  animeTopMatch,
  matchPersonForQuery,
  sameSearchTitle,
  topMatchWithAnime,
} from "../src/lib/search-top-match.ts";
import { metaLooksAnime } from "../src/lib/anime-detect.ts";
import type { Meta } from "../src/lib/cinemeta.ts";
import type { AnimeHit, SearchPerson } from "../src/lib/search.ts";

function hit(name: string, kitsuId: number, year: string): AnimeHit {
  return {
    malId: kitsuId,
    kitsuId,
    format: "TV",
    name,
    year,
    poster: null,
    background: null,
    overview: "",
    score: 8.5,
  };
}

test("an exact or prefix anime title becomes the top match", () => {
  const hits = [
    hit("Rascal Does Not Dream of Santa Claus", 48917, "2025"),
    hit("Rascal Does Not Dream of Bunny Girl Senpai", 41056, "2018"),
    hit("Bleach: Thousand-Year Blood War", 41467, "2022"),
    hit("Bleach: Thousand-Year Blood War - The Separation", 49900, "2023"),
  ];

  assert.equal(animeTopMatch(hits, "Rascal Does Not Dream of Santa Claus")?.meta.id, "kitsu:48917");
  assert.equal(animeTopMatch(hits, "rascal does not dream of")?.meta.id, "kitsu:41056");
  assert.equal(animeTopMatch(hits, "santa claus")?.meta.id, "kitsu:48917");
  assert.equal(
    animeTopMatch(hits, "bleach thousand")?.meta.name,
    "Bleach: Thousand-Year Blood War",
  );
});

test("anime ranking keeps exact matches, stable ties and unique phrases across scripts", () => {
  const entries = [
    hit("ＡＲＩＡ The Animation", 1, "2005"),
    hit("Aria: The Natural", 2, "2005"),
    hit("Aria 〜未来の私へ〜", 3, ""),
  ];
  assert.equal(animeTopMatch(entries, "aria")?.meta.id, "kitsu:1");
  assert.equal(animeTopMatch(entries, "ＡＲＩＡ THE NATURAL")?.meta.id, "kitsu:2");
  assert.equal(animeTopMatch(entries, "aria-the animation")?.meta.id, "kitsu:1");
  assert.equal(animeTopMatch(entries, "the natural")?.meta.id, "kitsu:2");
  assert.equal(animeTopMatch(entries, "ria the"), null);
  assert.equal(animeTopMatch(entries, "ARIA 未来の私へ")?.meta.id, "kitsu:3");
});

test("an exact top match keeps its source", () => {
  assert.equal(sameSearchTitle("Bleach", "bleach"), true);
  assert.equal(sameSearchTitle("Bleach", "bleach thousand"), false);
  assert.equal(
    sameSearchTitle("Rascal Does Not Dream of Bunny Girl Senpai", "rascal santa claus"),
    false,
  );
});

function title(id: string, name: string, releaseInfo?: string, extra = {}) {
  return {
    id,
    name,
    releaseInfo,
    type: id.includes(":tv:") ? "series" : "movie",
    ...extra,
  } as Meta;
}
const top = (meta: Meta) => ({ kind: "movie" as const, meta, popularity: 1 });

test("an anime that only shares some words does not replace the title people mean", () => {
  const visions = [hit("Star Wars: Visions", 1, "2021")];
  const starWars = top(title("tmdb:movie:1", "Star Wars: Starfighter", "2027"));
  const pick = (query: string, configured: typeof starWars, anime: AnimeHit[], titles: Meta[]) =>
    topMatchWithAnime(configured, animeTopMatch(anime, query), query, titles, metaLooksAnime)?.meta
      .name;
  assert.equal(pick("star wars", starWars, visions, []), "Star Wars: Starfighter");
  assert.equal(pick("star war", starWars, visions, []), "Star Wars: Starfighter");
  assert.equal(pick("star wars visions", starWars, visions, []), "Star Wars: Visions");

  const dune = title("tmdb:movie:2", "Dune", "2021");
  const partThree = top(title("tmdb:movie:3", "Dune: Part Three", "2026"));
  assert.equal(pick("dune", partThree, [hit("DUNE", 2, "")], [dune]), "Dune: Part Three");

  const bleach = top(title("tmdb:tv:4", "Bleach", "2004"));
  const tybw = [hit("Bleach: Thousand-Year Blood War", 3, "2022")];
  assert.equal(pick("bleach thousand", bleach, tybw, []), tybw[0].name);

  const shippuden = top(title("tmdb:tv:5", "Naruto Shippuden", "2007"));
  const naruto = title("tmdb:tv:6", "Naruto", "2002", {
    genres: ["Animation"],
    originalLanguage: "ja",
  });
  assert.equal(pick("naruto", shippuden, [hit("Naruto", 4, "2002")], [naruto]), "Naruto");
});

test("a film is only left out when it is the same work as a listed anime", () => {
  const listed = animeDuplicateFinder(
    [hit("DUNE", 1, ""), hit("One Piece", 2, "1999")],
    metaLooksAnime,
  );
  assert.equal(listed(title("tmdb:movie:1", "Dune", "2021")), false);
  assert.equal(listed(title("tmdb:tv:2", "ONE PIECE", "2023")), false);
  assert.equal(listed(title("tmdb:tv:3", "One Piece", "1999-")), true);
  assert.equal(listed(title("kitsu:12", "One Piece")), true);
  assert.equal(listed(title("tmdb:tv:4", "Frieren", "2023")), false);
});

function person(name: string): SearchPerson {
  return { id: 1, name, profile: "/profile.jpg", knownFor: "Cast", popularity: 10 };
}

test("Chainsaw cannot override Chainsaw Man or take Top Match before the anime arrives", () => {
  const query = "chainsaw man";
  const anime = animeTopMatch([hit("Chainsaw Man", 1, "2022")], query);
  assert.equal(anime?.meta.name, "Chainsaw Man");
  assert.equal(matchPersonForQuery([person("Chainsaw")], query), null);
  assert.equal(matchPersonForQuery([person("Chainsaw")], query, anime), null);
});

test("an exact title beats a partial person name while person queries still work", () => {
  const anime = animeTopMatch([hit("Chainsaw Man", 1, "2022")], "chainsaw man");
  assert.equal(matchPersonForQuery([person("Chainsaw Man Jr.")], "chainsaw man", anime), null);
  const actor = person("Keanu Reeves");
  assert.equal(matchPersonForQuery([actor], "keanu re"), actor);
  assert.equal(matchPersonForQuery([actor], "Keanu Reeves"), actor);
});
