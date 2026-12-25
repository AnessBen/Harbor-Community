import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { JSDOM } from "jsdom";
import * as React from "react";
import { createRoot } from "react-dom/client";
import ts from "typescript";

const require = createRequire(import.meta.url);

function load(path, mocks, globals = {}) {
  const source = readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    fileName: path,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  });
  const module = { exports: {} };
  new Function("require", "module", "exports", ...Object.keys(globals), outputText)(
    (name) => {
      assert.ok(Object.hasOwn(mocks, name), `Unexpected dependency: ${name}`);
      return mocks[name];
    },
    module,
    module.exports,
    ...Object.values(globals),
  );
  return module.exports;
}

// What each source answers when it has nothing. For TMDB that is also the answer without a key.
const NOTHING = {
  tmdb: {
    query: "dune",
    topMatch: null,
    people: [],
    movies: [],
    series: [],
    liveTv: [],
    anime: [],
    manga: [],
    music: [],
    ebooks: [],
    sports: [],
    characters: [],
    addonGroups: [],
    addons: [],
    intent: null,
  },
  anime: [],
  manga: [],
  music: [],
  ebooks: [],
  sports: [],
  characters: [],
  addons: { movies: [], series: [] },
  addonGroups: [],
  cinemeta: { movies: [], series: [] },
};

// The real provider on the real installation store. Every source is a promise the test settles,
// and the typing pause is a timer the test fires.
async function mountSearch(
  t,
  {
    settings = {},
    hiddenTabs = {},
    localAddons = [],
    tv = false,
    yieldToBrowser = async () => {},
  } = {},
) {
  const dom = new JSDOM("<!doctype html><div id='app'></div>");
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
  });

  const asked = [];
  const pending = new Map();
  const source = (name) => () => {
    asked.push(name);
    return new Promise((resolve) => pending.set(name, resolve));
  };
  const probe = Promise.withResolvers();
  const timers = new Map();
  const frames = new Map();
  let sendSlot;
  let indexReads = 0;
  let nextTimer = 1;
  const clock = {
    performance: { now: () => 0 },
    requestAnimationFrame: (run) => {
      frames.set(nextTimer, run);
      return nextTimer++;
    },
    cancelAnimationFrame: (id) => frames.delete(id),
    addEventListener: () => {},
    removeEventListener: () => {},
    setTimeout: (run) => {
      timers.set(nextTimer, run);
      return nextTimer++;
    },
    clearTimeout: (id) => timers.delete(id),
  };

  const install = load("src/lib/features/install.ts", {
    "@/lib/platform": { isAndroid: () => false },
    "@tauri-apps/api/core": { invoke: () => probe.promise },
    react: React,
  });
  const allSettings = {
    tmdbKey: "key",
    mangaEnabled: true,
    hideContent: {},
    metadataSources: {},
    metadataAddonOrder: [],
    ...settings,
  };
  const playlists = [];
  const { SearchProvider, useSearchActions, useSearchData } = load(
    "src/lib/search-context.tsx",
    {
      react: React,
      "react/jsx-runtime": require("react/jsx-runtime"),
      "./search-context-state": load("src/lib/search-context-state.ts", { react: React }),
      "@/lib/addons": { gatherCatalogAddons: async () => [] },
      "@/lib/anilist/character": { anilistCharacterSearch: source("characters") },
      "@/lib/anime-detect": { metaLooksAnime: () => false },
      "@/lib/auth": { useAuth: () => ({ authKey: null }) },
      "@/lib/ebook/api": { searchEBooks: source("ebooks") },
      "@/lib/features/install": install,
      "@/lib/feed/tags": { MOVIE_GENRES: { Animation: 16 } },
      "@/lib/hotkeys": { effectiveBinding: () => "ctrl+k", eventToBinding: () => "" },
      "@/lib/iptv/playlists-store": { usePlaylists: () => playlists },
      "@/lib/platform": { isWebOsTv: () => tv, isTvBuild: () => tv },
      "@/lib/yield-to-browser": { yieldToBrowser },
      "@/lib/manga/api": { searchManga: source("manga") },
      "@/lib/metadata-addons": { orderedMetadataAddons: (addons) => addons },
      "@/lib/metadata-sources": { addonKeyFromSource: () => null },
      "@/lib/music/catalog": { searchTyped: source("music") },
      "@/lib/parental": { useParental: () => ({ hiddenTabs }) },
      "@/lib/search": {
        searchAll: source("tmdb"),
        searchAnime: source("anime"),
        searchCinemeta: source("cinemeta"),
        searchLiveTvChannels: () => [],
      },
      "@/lib/search-addon-index": {
        searchAddonIndex: () => {
          indexReads++;
          return localAddons;
        },
      },
      "@/lib/search-addons": {
        createAddonSearchCatalogReader: () => null,
        mergeMetas: (primary, extra) => [...primary, ...extra],
        searchAddonCatalogs: source("addons"),
        searchAddonGroups: (_addons, _q, _group, slot) => {
          sendSlot = slot;
          return source("addonGroups")();
        },
      },
      "@/lib/search-display-state": load("src/lib/search-display-state.ts", {
        "./search-query.ts": load("src/lib/search-query.ts", {}),
      }),
      "@/lib/search-music-hits": { toMusicHits: (hits) => hits },
      "@/lib/search-query": load("src/lib/search-query.ts", {}),
      "@/lib/search-request-guard": load("src/lib/search-request-guard.ts", {}, { window: clock }),
      "@/lib/search-top-match": {
        addonTopMatch: () => null,
        addonsBeforeTmdb: () => [],
        animeTopMatch: () => null,
        prioritizedTopMatch: () => null,
        animeDuplicateFinder: () => () => false,
        topMatchWithAnime: (configured) => configured,
      },
      "@/lib/settings": { useSettings: () => ({ settings: allSettings }) },
      "@/lib/sports/search-events": { searchSportsEvents: source("sports") },
      "@/lib/torrent/magnet": { isDirectVideoUrl: () => false, isMagnetInput: () => false },
      "@/lib/view": { useView: () => ({ navDepth: 0, rootFrame: null }) },
    },
    {
      localStorage: { getItem: () => null, setItem: () => {} },
      window: clock,
    },
  );

  const snapshots = [];
  let data;
  let actions;
  const Reader = () => {
    data = useSearchData();
    snapshots.push(data);
    actions = useSearchActions();
    return null;
  };
  const root = createRoot(document.querySelector("#app"));
  t.after(() => React.act(async () => root.unmount()));
  await React.act(async () =>
    root.render(React.createElement(SearchProvider, null, React.createElement(Reader))),
  );

  const act = (run) => React.act(async () => void run());
  const pauseTyping = () =>
    act(() => {
      const due = [...timers.values()];
      timers.clear();
      for (const run of due) run();
    });
  return {
    snapshots,
    slot: (id, state, metas = []) => act(() => sendSlot({ id, name: id, state, metas })),
    indexReads: () => indexReads,
    frame: () =>
      act(() => {
        const due = [...frames.values()];
        frames.clear();
        for (const run of due) run();
      }),
    asked: () => [...asked].sort(),
    forget: () => asked.splice(0),
    results: () => data.results,
    status: () => data.status,
    // The overlay's own condition for its loading rows, as far as it depends on the search.
    loadingRows: () => !data.results && data.status !== "done",
    pauseTyping,
    async search(query) {
      await act(() => actions.setQuery(query));
      await pauseTyping();
    },
    installation: (features) => act(() => probe.resolve(features)),
    installationUnreadable: () => act(() => probe.reject(new Error("no native host"))),
    answer: (name, value = NOTHING[name]) => act(() => pending.get(name)(value)),
  };
}

const DUNE = { movies: [{ id: "tt1160419", type: "movie", name: "Dune" }], series: [] };

const QUERIED_ALWAYS = [
  "addonGroups",
  "addons",
  "anime",
  "characters",
  "cinemeta",
  "sports",
  "tmdb",
];

test("optional lookups wait until the installation is known", async (t) => {
  for (const [component, lookup] of [
    ["manga", "manga"],
    ["music", "music"],
    ["ebook", "ebooks"],
  ]) {
    await t.test(`only ${component} is installed`, async (t) => {
      const search = await mountSearch(t);
      await search.search("dune");
      // The boot watchdog let the app start while the native answer was still out. Until it is
      // here the store reports every component as installed, so it must not be acted on yet.
      assert.deepEqual(search.asked(), QUERIED_ALWAYS);

      search.forget();
      await search.installation({ manga: false, music: false, ebook: false, [component]: true });
      await search.pauseTyping();
      assert.deepEqual(search.asked(), [...QUERIED_ALWAYS, lookup].sort());
    });
  }
});

test("a search is not started over when no optional lookup was waiting", async (t) => {
  for (const [reason, options, installed] of [
    ["nothing optional is installed", {}, {}],
    ["manga is, with manga search off", { settings: { mangaEnabled: false } }, { manga: true }],
  ]) {
    await t.test(reason, async (t) => {
      const search = await mountSearch(t, options);
      await search.search("dune");
      await search.answer("addons", DUNE);
      search.forget();
      await search.installation({ manga: false, music: false, ebook: false, ...installed });
      await search.pauseTyping();
      assert.deepEqual(search.asked(), []);
      assert.equal(search.results()?.movies[0].name, "Dune");
    });
  }
});

test("every lookup runs where the installation cannot be read", async (t) => {
  const search = await mountSearch(t);
  await search.installationUnreadable();
  await search.search("dune");
  assert.deepEqual(search.asked(), [...QUERIED_ALWAYS, "ebooks", "manga", "music"].sort());
});

test("manga is not asked with manga search switched off", async (t) => {
  const search = await mountSearch(t, { settings: { mangaEnabled: false } });
  await search.installation({});
  await search.search("dune");
  assert.deepEqual(search.asked(), [...QUERIED_ALWAYS, "ebooks", "music"].sort());
});

test("the loading rows stay until there is something to show", async (t) => {
  for (const [reason, installed, options] of [
    ["eBooks left out", { ebook: false }, {}],
    ["Music left out", { music: false }, {}],
    ["Manga left out", { manga: false }, {}],
    ["manga search off", {}, { settings: { mangaEnabled: false } }],
    ["anime hidden", {}, { hiddenTabs: { anime: true } }],
    ["anime hidden, no manga", { manga: false }, { hiddenTabs: { anime: true } }],
    ["add-on metadata only", {}, { settings: { addonOnlyMetadata: true } }],
    ["every source queried", {}, {}],
  ]) {
    await t.test(reason, async (t) => {
      const search = await mountSearch(t, options);
      await search.installation(installed);
      await search.search("dune");
      assert.equal(search.status(), "loading");
      assert.ok(search.loadingRows(), "no queried source has answered yet");

      await search.answer("sports");
      assert.ok(search.loadingRows(), "one has, with nothing to show");

      await search.answer("addons", DUNE);
      assert.ok(!search.loadingRows());
      assert.equal(search.results().movies[0].name, "Dune");
    });
  }
});

test("a search that finds nothing keeps the loading rows to the end", async (t) => {
  const search = await mountSearch(t);
  await search.installation({});
  await search.search("dune");
  for (const name of search.asked()) {
    assert.ok(search.loadingRows(), `before ${name}`);
    await search.answer(name);
  }
  assert.equal(search.status(), "done");
  assert.deepEqual(search.results()?.movies, []);
});

test("everything the panel can show takes the place of the loading rows", async (t) => {
  for (const [what, part] of [
    ["intent", { intent: { kind: "year", year: 1984, label: "Movies from 1984" } }],
    ["tmdbUnavailable", { tmdbUnavailable: true }],
    ["people", { people: [{ id: 1, name: "Denis Villeneuve" }] }],
  ]) {
    await t.test(`TMDB's ${what}`, async (t) => {
      const search = await mountSearch(t);
      await search.installation({});
      await search.search("dune");
      await search.answer("tmdb", { ...NOTHING.tmdb, ...part });
      assert.deepEqual(search.results()?.[what], part[what]);
    });
  }
  await t.test("an add-on found by name", async (t) => {
    const local = { id: "addon", name: "Dune Catalogue", installed: true };
    const search = await mountSearch(t, { localAddons: [local] });
    await search.installation({});
    await search.search("dune");
    await search.answer("sports");
    assert.deepEqual(search.results()?.addons, [local]);
  });
});

test("a replacement query never publishes the previous response or its completion", async (t) => {
  const search = await mountSearch(t);
  await search.search("dune");
  for (const source of QUERIED_ALWAYS)
    await search.answer(source, source === "addons" ? DUNE : undefined);
  assert.equal(search.status(), "done");
  assert.equal(search.results()?.movies[0].name, "Dune");
  await search.search("arrival");
  const first = search.snapshots.find((s) => s.query === "arrival");
  assert.equal(first.status, "typing");
  assert.equal(first.results, null);
  assert.deepEqual(first.addonQueries, []);
});

test("TV publishes local hits once, skips empty responses and keeps the last pending frame", async (t) => {
  const local = { id: "addon", name: "Dune Catalogue", installed: true };
  const search = await mountSearch(t, { tv: true, localAddons: [local] });
  await search.search("dune");
  await search.frame();
  const first = search.results();
  assert.deepEqual(first.addons, [local]);
  await search.answer("sports");
  await search.frame();
  assert.equal(search.results(), first);
  for (const name of search.asked()) {
    if (name !== "addons" && name !== "sports") await search.answer(name);
  }
  await search.answer("addons", DUNE);
  assert.equal(search.status(), "done");
  assert.equal(search.results().movies[0].name, "Dune");
  assert.equal(search.indexReads(), 1);
  const final = search.results();
  await search.frame();
  assert.equal(search.results(), final);
  await search.search("arrival");
  await search.frame();
  assert.equal(search.indexReads(), 2);
});

test("TV search keeps addon order and publishes slot bursts with the next provider frame", async (t) => {
  const search = await mountSearch(t, { tv: true });
  await search.search("dune");
  const previous = search.snapshots.length;
  await search.slot("b", "pending");
  await search.slot("a", "pending");
  assert.equal(search.snapshots.length, previous);
  await search.frame();
  assert.ok(search.loadingRows());
  const slots = () => search.snapshots.at(-1).addonQueries.map((q) => [q.id, q.state]);
  assert.deepEqual(slots(), [
    ["b", "pending"],
    ["a", "pending"],
  ]);
  await search.answer("tmdb");
  await search.slot("a", "failed");
  await search.slot("b", "ok", DUNE.movies);
  await search.answer("addons", DUNE);
  await search.frame();
  assert.deepEqual(slots(), [
    ["b", "ok"],
    ["a", "failed"],
  ]);
  assert.equal(search.results().movies[0].name, "Dune");
  const first = search.results();
  await search.slot("a", "empty");
  for (const name of search.asked())
    if (name !== "addons" && name !== "tmdb") await search.answer(name);
  assert.equal(search.status(), "done");
  assert.deepEqual(slots(), [
    ["b", "ok"],
    ["a", "empty"],
  ]);
  assert.equal(search.results(), first);
  await search.slot("c", "failed");
  await search.search("arrival");
  await search.frame();
  assert.deepEqual(slots(), []);
});

test("TV cancels a pending result when the query changes and settles empty searches", async (t) => {
  const search = await mountSearch(t, { tv: true });
  await search.search("arrival");
  await search.answer("addons", DUNE);
  search.forget();
  await search.search("dune");
  await search.frame();
  assert.equal(search.results(), null);
  assert.equal(search.indexReads(), 1);
  for (const name of search.asked()) await search.answer(name);
  assert.equal(search.status(), "done");
  assert.deepEqual(search.results().movies, []);
});

test("TV keeps loading while the last optional source is outstanding", async (t) => {
  for (const last of ["music", "ebooks", "sports"]) {
    await t.test(last, async (t) => {
      const search = await mountSearch(t, { tv: true });
      await search.installation({ music: true, ebook: true });
      await search.search("dune");
      assert.ok(search.asked().includes(last));
      for (const name of search.asked()) if (name !== last) await search.answer(name);
      await search.frame();
      assert.equal(search.status(), "loading");
      assert.ok(search.loadingRows());
      await search.answer(last);
      assert.equal(search.status(), "done");
    });
  }
});

test("TV spaces search launches without waiting for an earlier provider to answer", async (t) => {
  const turns = [];
  const search = await mountSearch(t, {
    tv: true,
    yieldToBrowser: () => new Promise((resume) => turns.push(resume)),
  });
  await search.installation({ music: true, ebook: true });
  await search.search("dune");
  assert.equal(turns.length, 1);
  assert.ok(!search.asked().includes("anime"));
  await React.act(async () => turns.shift()());
  assert.ok(search.asked().includes("anime"));
  assert.ok(!search.asked().includes("music"));
  assert.equal(turns.length, 1);
  while (turns.length) await React.act(async () => turns.shift()());
  assert.ok(search.asked().includes("music"));
  assert.ok(search.asked().includes("sports"));
});

test("TV drops superseded lookups while yielding to input", async (t) => {
  const task = Promise.withResolvers();
  const search = await mountSearch(t, { tv: true, yieldToBrowser: () => task.promise });
  await search.installation({ music: true, ebook: true });
  await search.search("dune");
  assert.ok(search.asked().includes("tmdb"));
  await search.search("");
  await React.act(async () => task.resolve());
  assert.equal(search.asked().includes("music"), false);
  assert.equal(search.asked().includes("sports"), false);
});

test("TV search prioritizes nearby lists, drains the rest, and cancels on close", async () => {
  const { window } = new JSDOM("<main class='harbor-search-body'></main>");
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const observers = new Map();
  const frames = new Set();
  const timers = new Set();
  const enqueue = (queue) => (fn) => {
    queue.add(fn);
    return fn;
  };
  const tick = async (queue) => {
    assert.equal(queue.size, 1);
    const [fn] = queue;
    queue.delete(fn);
    await React.act(async () => {
      fn();
      if (queue === frames) assert.equal(frames.size, 0, "no new batch before React commits");
    });
  };
  const { ResultList } = load(
    "src/components/search/result-list.tsx",
    {
      react: React,
      "react/jsx-runtime": require("react/jsx-runtime"),
      "@/lib/platform": { isWebOsTv: () => true, isTvBuild: () => true },
    },
    {
      requestAnimationFrame: enqueue(frames),
      cancelAnimationFrame: (fn) => frames.delete(fn),
      window: { setTimeout: enqueue(timers) },
      clearTimeout: (fn) => timers.delete(fn),
      IntersectionObserver: class {
        constructor(fn) {
          this.fn = fn;
        }
        observe(node) {
          observers.set(node, this.fn);
        }
        disconnect() {
          for (const [node, fn] of observers) if (fn === this.fn) observers.delete(node);
        }
      },
    },
  );
  const main = document.querySelector("main");
  const root = createRoot(main);
  const list = (key, primary = false) =>
    React.createElement(
      ResultList,
      { key, primary, className: "grid" },
      Array.from({ length: 6 }, (_, i) => React.createElement("button", { key: i }, i)),
    );
  const counts = () => Array.from(main.children, (el) => el.children.length);
  try {
    await React.act(async () => root.render([list("distant"), list("near"), list("movies", true)]));
    await React.act(async () => observers.get(main.children[1])([{ isIntersecting: true }]));
    assert.deepEqual(counts(), [0, 0, 3]);
    await tick(frames);
    assert.deepEqual(counts(), [0, 0, 6]);
    await tick(frames);
    await tick(frames);
    assert.deepEqual(counts(), [0, 6, 6]);
    assert.equal(frames.size, 0);
    await tick(timers);
    await tick(frames);
    assert.deepEqual(counts(), [3, 6, 6]);
    assert.equal(timers.size, 1);
  } finally {
    await React.act(async () => root.unmount());
    window.close();
  }
  assert.equal(observers.size + timers.size + frames.size, 0);
});

test("Big Picture includes enabled Music and eBook results with the same actions on both renderers", () => {
  const music = [{ id: "track:1", title: "Dune", subtitle: "Composer", kind: "track" }];
  const ebooks = [{ id: "library:9", title: "Dune", authors: ["Author"] }];
  const results = { ...NOTHING.tmdb, music, ebooks };
  const features = { music: true, ebook: true };
  const { useBpSearch, bpSectionItems } = load("src/views/big-picture/use-bp-search.ts", {
    react: React,
    "@/lib/search-context": {
      useSearch: () => ({ query: "dune", status: "done", results, addonQueries: [] }),
    },
    "@/lib/search-display-state": {
      getSearchDisplayState: () => ({ currentResults: results, hasResults: true }),
    },
    "@/lib/settings": { useSettings: () => ({ settings: { hideContent: {} } }) },
    "@/lib/features/install": {
      useInstallFeatures: () => features,
      useInstallFeaturesReady: () => true,
    },
    "@/lib/iptv/playlists-store": { usePlaylists: () => [] },
    "@/lib/parental": { useParental: () => ({ hiddenTabs: {} }) },
    "@/lib/i18n": { useUiLanguage: () => "en" },
    "@/lib/search-top-match": { matchPersonForQuery: () => null },
    "@/components/search/use-collection-hits": { useCollectionHits: () => [] },
    "./bp-i18n": { useBpT: () => (key) => key },
  });
  function search(filter) {
    let state;
    function Probe() {
      state = useBpSearch(filter);
      return null;
    }
    require("react-dom/server").renderToStaticMarkup(React.createElement(Probe));
    return state;
  }
  assert.equal(search("all").total, 2);
  const events = [];
  const navigation = load(
    "src/lib/music/navigation.ts",
    { "../spooktober-navigation": {} },
    { window: { dispatchEvent() {} } },
  );
  const { bpSearchCellReader } = load("src/views/big-picture/search/bp-search-cells.tsx", {
    "../use-bp-search": { bpSectionItems },
    "react/jsx-runtime": require("react/jsx-runtime"),
    "./bp-search-face": { searchTemplate: () => () => null },
    "../bp-tile-face": {},
    "@/lib/music/navigation": navigation,
    "@/lib/sfx": { SFX: { click() {} } },
    "@/components/addon-logo": {},
    "@/lib/addon-url": {},
    "@/lib/big-picture": { exitBigPicture: () => events.push("exit") },
    "@/lib/search-manga-resolve": {},
    "../bp-result-card": {},
    "../bp-tile": {},
    "../bp-search-rows": { BpSearchCard: () => null },
  });
  for (const filter of ["music", "ebooks"]) {
    const { chips, slots, total } = search(filter);
    assert.equal(total, 1);
    assert.equal(chips.find((c) => c.id === filter).count, 1);
    const readCells = bpSearchCellReader({
      onCommit: () => events.push("commit"),
      openMusic: () => events.push(navigation.takeMusicSearchRequest()),
      openEBook: (book) => events.push(book),
    });
    const [cell] = readCells(slots[0]);
    const copy = { ...slots[0], [filter]: [...slots[0][filter]], pending: false };
    assert.equal(readCells(copy)[0], cell);
    const revised = { ...copy, [filter]: [{ ...copy[filter][0], title: "Updated" }] };
    assert.notEqual(readCells(revised)[0], cell);
    assert.notEqual(bpSearchCellReader({})(slots[0])[0], cell);
    assert.equal(cell.node.props.activate, cell.scene.activate);
    cell.scene.activate();
  }
  assert.deepEqual(events, ["commit", "Dune Composer", "exit", "commit", ebooks[0], "exit"]);
  features.music = false;
  features.ebook = false;
  assert.ok(!search("all").slots.some((s) => s.group === "music" || s.group === "ebooks"));
});
