import type { MusicTrack } from "./types";
export const queueTrackKey = (track: MusicTrack) =>
  `${track.collectionOrigin?.connectorId ?? track.connectorId ?? ""}:${track.collectionOrigin?.id ?? track.id}`;
export type QueueOrderSnapshot = {
  visited: string[];
  history: string[];
  forward: string[];
  order: string[];
  signature: string;
};
type Modes = { shuffle: boolean; repeat: "off" | "all" | "one" };

function deal(keys: string[], random: () => number): string[] {
  const out = [...keys];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Listening order, kept apart from the album's stored order: shuffle deals it up front so Up next reads what will play. */
export class MusicQueueOrder {
  private visited = new Set<string>();
  private history: string[] = [];
  private forward: string[] = [];
  private order: string[] = [];
  // The lap dealt for after the wrap under repeat all, so the preview and the advance agree on it.
  private nextLap: string[] = [];
  private nextLapFor: string[] | null = null;
  private signature = "";

  snapshot(queue: MusicTrack[], index: number, shuffle: boolean): QueueOrderSnapshot {
    if (shuffle) this.shuffledOrder(queue, index, Math.random);
    return {
      visited: [...this.visited],
      history: [...this.history],
      forward: [...this.forward],
      order: [...this.order],
      signature: this.signature,
    };
  }
  restore(value: QueueOrderSnapshot, queue: MusicTrack[]): void {
    const keys = new Set(queue.map(queueTrackKey));
    const clean = (values: unknown): string[] =>
      Array.isArray(values)
        ? values.filter((v): v is string => typeof v === "string" && keys.has(v))
        : [];
    this.visited = new Set(clean(value.visited));
    this.history = clean(value.history);
    this.forward = clean(value.forward);
    this.order = clean(value.order);
    this.signature = typeof value.signature === "string" ? value.signature : "";
  }

  reset() {
    this.visited.clear();
    this.history = [];
    this.forward = [];
    this.order = [];
    this.signature = "";
  }

  private shuffledOrder(queue: MusicTrack[], index: number, random: () => number): string[] {
    const keys = queue.map(queueTrackKey);
    const signature = `${keys.length}:${keys[0] ?? ""}:${keys[keys.length - 1] ?? ""}`;
    const currentKey = queue[index] ? queueTrackKey(queue[index]) : "";
    const known = new Set(this.order);
    const stale =
      this.signature !== signature ||
      this.order.length !== keys.length ||
      keys.some((key) => !known.has(key));
    if (!stale) return this.order;

    // The track already playing keeps its place at the head, the rest are dealt behind it.
    const rest = deal(
      keys.filter((key) => key !== currentKey),
      random,
    );
    this.order = currentKey ? [currentKey, ...rest] : rest;
    this.signature = signature;
    return this.order;
  }

  /** A fresh permutation for the next lap; the last few songs of this lap stay out of its first few. */
  private lapAfter(order: string[], random: () => number): string[] {
    if (this.nextLapFor === order) return this.nextLap;
    // Under half the lap: a gap of exactly half deals the same songs into every lap's first half.
    const gap = Math.max(1, Math.min(3, Math.floor((order.length - 1) / 2)));
    const tail = new Set(order.slice(order.length - gap));
    const fresh = deal(
      order.filter((key) => !tail.has(key)),
      random,
    );
    this.nextLap = [...fresh.slice(0, gap), ...deal([...fresh.slice(gap), ...tail], random)];
    this.nextLapFor = order;
    return this.nextLap;
  }

  /** The tracks that will actually play next, so a list can show the truth. */
  upcoming(
    queue: MusicTrack[],
    index: number,
    modes: Modes,
    count: number,
    random = Math.random,
  ): MusicTrack[] {
    if (!queue.length || count <= 0) return [];
    if (modes.repeat === "one") return [];
    if (!modes.shuffle) {
      const ahead = queue.slice(index + 1, index + 1 + count);
      if (ahead.length >= count || modes.repeat !== "all") return ahead;
      return [...ahead, ...queue.slice(0, Math.max(0, count - ahead.length))];
    }
    const order = this.shuffledOrder(queue, index, random);
    const byKey = new Map(queue.map((track) => [queueTrackKey(track), track]));
    const currentKey = queue[index] ? queueTrackKey(queue[index]) : "";
    // next() resumes from the last "play next" pick it consumes, so the walk starts there too.
    const at = order.indexOf(this.forward.find((key) => byKey.has(key)) ?? currentKey);
    const out: MusicTrack[] = [];
    // The queued "play next" picks are consumed first, so they lead the preview too.
    for (let i = this.forward.length - 1; i >= 0 && out.length < count; i -= 1) {
      const track = byKey.get(this.forward[i]);
      if (track) out.push(track);
    }
    for (let step = 1; step <= order.length && out.length < count; step += 1) {
      const position = at + step;
      if (position >= order.length && modes.repeat !== "all") break;
      const key =
        position >= order.length
          ? this.lapAfter(order, random)[position - order.length]
          : order[position];
      if (key === currentKey || (modes.repeat === "off" && this.visited.has(key))) continue;
      const track = byKey.get(key);
      if (track && !out.some((item) => queueTrackKey(item) === key)) out.push(track);
    }
    return out;
  }

  /** Where the back button would land, without consuming the history that answers it. */
  peekPrevious(queue: MusicTrack[], index: number, shuffle: boolean) {
    if (!shuffle) return queue[index - 1] ?? null;
    for (let at = this.history.length - 1; at >= 0; at -= 1) {
      const key = this.history[at];
      const previous = queue.find((track) => queueTrackKey(track) === key);
      if (previous) return previous;
    }
    return null;
  }

  previous(queue: MusicTrack[], index: number, shuffle: boolean) {
    if (!shuffle) return queue[index - 1] ?? null;
    while (this.history.length) {
      const key = this.history.pop();
      const previous = queue.find((track) => queueTrackKey(track) === key);
      if (previous) {
        if (queue[index]) this.forward.push(queueTrackKey(queue[index]));
        return previous;
      }
    }
    return null;
  }

  next(
    queue: MusicTrack[],
    index: number,
    modes: Modes,
    auto: boolean,
    priority?: MusicTrack | null,
    random = Math.random,
  ) {
    const current = queue[index];
    if (!queue.length) return null;
    if (auto && modes.repeat === "one") return current ?? null;
    const remember = (next: MusicTrack | null) => {
      if (next && current) {
        this.history.push(queueTrackKey(current));
        if (this.history.length > 500) this.history.shift();
      }
      return next;
    };
    if (current) this.visited.add(queueTrackKey(current));
    if (priority) {
      const next = queue.find(
        (track, at) => at !== index && queueTrackKey(track) === queueTrackKey(priority),
      );
      if (next) {
        this.forward = [];
        return remember(next);
      }
    }
    if (!modes.shuffle)
      return remember(queue[index + 1] ?? (modes.repeat === "all" ? queue[0] : null));
    while (this.forward.length) {
      const key = this.forward.pop();
      const next = queue.find((track) => queueTrackKey(track) === key);
      if (next) return remember(next);
    }
    const order = this.shuffledOrder(queue, index, random);
    const byKey = new Map(queue.map((track) => [queueTrackKey(track), track]));
    const currentKey = current ? queueTrackKey(current) : "";
    const at = order.indexOf(currentKey);
    for (let step = 1; step <= order.length; step += 1) {
      const position = at + step;
      if (position >= order.length && modes.repeat !== "all") break;
      if (position >= order.length) {
        const lap = this.lapAfter(order, random);
        const head = lap.find((key) => key !== currentKey && byKey.has(key));
        if (!head) break;
        this.order = lap;
        this.visited.clear();
        if (currentKey) this.visited.add(currentKey);
        return remember(byKey.get(head)!);
      }
      const key = order[position];
      if (key === currentKey) continue;
      const track = byKey.get(key);
      if (!track) continue;
      if (this.visited.has(key)) {
        if (modes.repeat !== "all") continue;
        // A full lap under repeat-all starts the order again rather than stalling.
        this.visited.clear();
        if (currentKey) this.visited.add(currentKey);
      }
      return remember(track);
    }
    // A lone track under repeat-all has no other track to deal, so it follows itself.
    if (modes.repeat === "all" && current && queue.length === 1) return remember(current);
    return remember(null);
  }
}
