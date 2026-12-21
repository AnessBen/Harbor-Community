import { invoke, type InvokeArgs } from "@tauri-apps/api/core";
import { activeProfileId } from "@/lib/active-profile-id";
import { ANDROID_MPV_STATE, androidCommand, type AndroidState } from "@/lib/player/android-mpv";
import type { MusicTrack } from "./types";

let session = "";
let loaded = false;
export function listenAndroidMusic(
  emit: (payload: { event: string; [key: string]: unknown }) => void,
) {
  window.addEventListener(ANDROID_MPV_STATE, (event) => {
    const state = (event as CustomEvent<AndroidState>).detail;
    if (!session || state.session !== session) return;
    if (state.status === "ended" || state.status === "error") {
      session = "";
      emit({ event: "end-file", reason: state.status === "ended" ? "eof" : "error" });
      return;
    }
    if (!state.firstFrameReady) return;
    const property = (name: string, data: unknown) =>
      emit({ event: "property-change", name, data });
    property("pause", state.status === "paused");
    if (!loaded) {
      loaded = true;
      emit({ event: "file-loaded" });
    }
    property("duration", state.durationSec);
    property("time-pos", state.positionSec);
    if (state.volume !== undefined) property("volume", state.volume * 100);
  });
}

type Library = { likedTracks: MusicTrack[]; recents: MusicTrack[]; queue: MusicTrack[] };
function library(command: string, args: Record<string, unknown>) {
  const key = "harbor.android.music." + activeProfileId();
  const data: Library = JSON.parse(localStorage.getItem(key) ?? "null") ?? {
    likedTracks: [],
    recents: [],
    queue: [],
  };
  if (command === "music_db_init") return { ...data, likedIds: data.likedTracks.map((t) => t.id) };
  const track = args.track as MusicTrack;
  if (command === "music_set_queue") data.queue = args.tracks as MusicTrack[];
  if (command === "music_add_recent")
    data.recents = [track, ...data.recents.filter((t) => t.id !== track.id)].slice(0, 50);
  if (command === "music_set_liked") {
    data.likedTracks = data.likedTracks.filter((t) => t.id !== track.id);
    if (args.liked) data.likedTracks.unshift(track);
  }
  localStorage.setItem(
    key,
    JSON.stringify(data, (name, value) =>
      name === "playbackUrl" ||
      (name === "artwork" && typeof value === "string" && value.includes("?"))
        ? ""
        : value,
    ),
  );
}

export async function androidMusicCommand<T>(cmd: string, args: InvokeArgs = {}): Promise<T> {
  const values = args as Record<string, unknown>;
  switch (cmd) {
    case "music_db_init":
    case "music_set_queue":
    case "music_add_recent":
    case "music_set_liked":
      return library(cmd, values) as T;
    case "music_play_track":
      session = crypto.randomUUID();
      loaded = false;
      return invoke(cmd, { ...values, session });
    case "music_engine_pause":
      return androidCommand(session, "pause", !!values.paused) as Promise<T>;
    case "music_engine_stop": {
      const id = session;
      session = "";
      return androidCommand(id, "stop") as Promise<T>;
    }
    case "music_engine_seek":
      return androidCommand(session, "seek", Number(values.position)) as Promise<T>;
    case "music_engine_set_volume":
      return androidCommand(session, "volume", Number(values.volume) * 100) as Promise<T>;
    default:
      return invoke(cmd, args);
  }
}
