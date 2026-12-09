import { describe, expect, it, vi } from "vitest";
import { resources } from "@/content/home";
import { youTubeEmbedUrl } from "./youtube";

// home.ts builds one PDF link with publicAsset(); the real config needs Supabase env vars.
vi.mock("@/config", () => ({ publicAsset: (path: string) => `/${path}` }));

describe("youTubeEmbedUrl", () => {
  it("embeds a watch link", () =>
    expect(youTubeEmbedUrl("https://www.youtube.com/watch?v=1ENiVwk8idM")).toBe("https://www.youtube.com/embed/1ENiVwk8idM"));
  it("embeds a youtu.be link", () =>
    expect(youTubeEmbedUrl("https://youtu.be/8hyL9DXYFZc")).toBe("https://www.youtube.com/embed/8hyL9DXYFZc"));
  it("keeps the start time", () =>
    expect(youTubeEmbedUrl("https://www.youtube.com/watch?v=yi29dbPnu28&t=1083s")).toBe(
      "https://www.youtube.com/embed/yi29dbPnu28?start=1083"));
  it("reads h/m/s start times", () =>
    expect(youTubeEmbedUrl("https://youtu.be/yi29dbPnu28?t=1m5s")).toBe("https://www.youtube.com/embed/yi29dbPnu28?start=65"));
  it("embeds a playlist page", () =>
    expect(youTubeEmbedUrl("https://www.youtube.com/playlist?list=PLGs0VKk2DiYw-L-RibttcvK-WBZm8WLEP")).toBe(
      "https://www.youtube.com/embed/videoseries?list=PLGs0VKk2DiYw-L-RibttcvK-WBZm8WLEP"));
  it("embeds the playlist of a video-in-playlist link", () =>
    expect(youTubeEmbedUrl("https://www.youtube.com/watch?v=762uvOU8QCs&list=PL9V14Gc9LIP3yI985hgqfL1_AF8i3UyVF")).toBe(
      "https://www.youtube.com/embed/videoseries?list=PL9V14Gc9LIP3yI985hgqfL1_AF8i3UyVF"));
  it("ignores other sites and bad URLs", () => {
    expect(youTubeEmbedUrl("https://www.instructables.com/Intro-to-Arduino/")).toBeNull();
    expect(youTubeEmbedUrl("not a url")).toBeNull();
  });
  it("can play every video on the home page inline", () => {
    for (const r of resources.filter((r) => r.type === "video")) expect(youTubeEmbedUrl(r.url), r.title).not.toBeNull();
  });
});
