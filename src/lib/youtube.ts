// Turns a YouTube link (watch, youtu.be, shorts or playlist) into an address that plays inside an <iframe>.

const ID = /^[\w-]{11}$/;

/** "1083s", "1083", "17m3s" or "1h2m3s" → seconds; null if it isn't a time. */
function parseStart(t: string | null): number | null {
  if (!t) return null;
  if (/^\d+s?$/.test(t)) return parseInt(t, 10);
  const m = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  if (!m || !m[0]) return null;
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

/**
 * Embed URL for a YouTube link, or null when the link isn't a YouTube video or playlist.
 * Playlists play from their first video; a `t=` start time is kept.
 */
export function youTubeEmbedUrl(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www|m|music)\./, "");
  let id: string | null = null;
  if (host === "youtu.be") {
    id = u.pathname.slice(1).split("/")[0];
  } else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (u.pathname === "/watch") id = u.searchParams.get("v");
    else {
      const m = u.pathname.match(/^\/(?:embed|shorts|live)\/([\w-]{11})/);
      if (m) id = m[1];
    }
  } else {
    return null;
  }

  const list = u.searchParams.get("list");
  const start = parseStart(u.searchParams.get("t") ?? u.searchParams.get("start"));
  const params = new URLSearchParams();
  if (list) params.set("list", list);
  if (start) params.set("start", String(start));
  const query = params.toString() ? `?${params}` : "";

  // A playlist link with a video in it can fail if that one video blocks embedding, so the
  // playlist itself is embedded whenever there is one.
  if (list) return `https://www.youtube.com/embed/videoseries${query}`;
  if (id && ID.test(id)) return `https://www.youtube.com/embed/${id}${query}`;
  return null;
}
