type RuntimeEpisode = {
  seasonNumber: number;
  episodeNumber: number;
  runtime: number | null | undefined;
};

const runtimesByScope = new Map<string, Map<string, number>>();
const listenersByScope = new Map<string, Set<() => void>>();

const coordinate = (season: number, episode: number) => `${season}:${episode}`;

/** Shares only runtimes already present in a rendered episode list. */
export function rememberRenderedEpisodeRuntimes(scope: string, episodes: readonly RuntimeEpisode[]): void {
  let runtimes = runtimesByScope.get(scope);
  if (!runtimes) {
    runtimes = new Map();
    runtimesByScope.set(scope, runtimes);
  }
  let changed = false;
  for (const episode of episodes) {
    if (!episode.runtime || episode.runtime <= 0) continue;
    const key = coordinate(episode.seasonNumber, episode.episodeNumber);
    if (runtimes.get(key) === episode.runtime) continue;
    runtimes.set(key, episode.runtime);
    changed = true;
  }
  if (changed) listenersByScope.get(scope)?.forEach((listener) => listener());
}

export function renderedEpisodeRuntime(scope: string, season: number, episode: number): number | null {
  return runtimesByScope.get(scope)?.get(coordinate(season, episode)) ?? null;
}

export function subscribeRenderedEpisodeRuntimes(scope: string, listener: () => void): () => void {
  const listeners = listenersByScope.get(scope) ?? new Set<() => void>();
  listenersByScope.set(scope, listeners);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) listenersByScope.delete(scope);
  };
}
