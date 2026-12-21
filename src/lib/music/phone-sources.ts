export type LinkSource = "Spotify" | "YouTube Music";

export function musicEmbed(source: LinkSource, input: string): string | null {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  if (source === "Spotify") {
    if (url.hostname !== "open.spotify.com") return null;
    const match = /^\/(?:intl-[a-z]+\/)?(track|album|playlist|artist)\/([a-zA-Z0-9]{22})\/?$/.exec(
      url.pathname,
    );
    return match ? "https://open.spotify.com/embed/" + match[1] + "/" + match[2] : null;
  }
  const short = url.hostname === "youtu.be";
  if (
    !short &&
    !["music.youtube.com", "youtube.com", "www.youtube.com", "m.youtube.com"].includes(url.hostname)
  )
    return null;
  if (url.pathname === "/playlist" && !short) {
    const list = url.searchParams.get("list");
    return list && /^[\w-]{2,128}$/.test(list)
      ? "https://www.youtube.com/embed/videoseries?list=" + list
      : null;
  }
  const id = short
    ? url.pathname.slice(1)
    : url.pathname === "/watch"
      ? url.searchParams.get("v")
      : null;
  return id && /^[\w-]{11}$/.test(id) ? "https://www.youtube.com/embed/" + id : null;
}
