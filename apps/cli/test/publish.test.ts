import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type {
  OssclipConfig,
  Probe,
  PublishProvider,
  PublishReceipt,
  PublishRequest,
  PublishTarget,
  YoutubePack,
} from "@ossclip/core";
import {
  POSTIZ_API_KEY_ENV,
  attachDeliveryMedia,
  buildPublishPosts,
  loadPublishPack,
  runPublish,
} from "../src/publish";

const targets: PublishTarget[] = [
  { id: "a", provider: "linkedin", name: "Ahsan" },
  { id: "b", provider: "instagram", name: "codewithahsan" },
  { id: "c", provider: "linkedin", name: "VisionWise" },
];

const pack: YoutubePack = {
  titles: ["The title", "Alt", "Third"],
  description: "d",
  hashtags: ["#a"],
  tags: [],
  linkedinPost: "authored linkedin",
  platformCaptions: { instagram: "authored insta" },
} as unknown as YoutubePack;

describe("loadPublishPack", () => {
  it("prefers the approved file over a provider-keyed cache", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ossclip-pub-"));
    await writeFile(
      join(dir, "youtube-abcd1234.json"),
      JSON.stringify({ ...pack, titles: ["cached title", "x", "y"] }),
    );
    await writeFile(
      join(dir, "youtube-pack-approved.json"),
      JSON.stringify({ ...pack, titles: ["approved title", "x", "y"] }),
    );
    const loaded = await loadPublishPack(dir);
    expect(loaded?.titles[0]).toBe("approved title");
  });

  it("skips a corrupt candidate instead of dying on it", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ossclip-pub-"));
    await writeFile(join(dir, "youtube-pack-approved.json"), "{not json");
    await writeFile(join(dir, "youtube-abcd1234.json"), JSON.stringify(pack));
    expect((await loadPublishPack(dir))?.titles[0]).toBe("The title");
  });
});

describe("size-cap grouping and messages", () => {
  const li = targets[0]!;
  const insta = targets[1]!;

  it("attachDeliveryMedia sets videoPath only on capped posts, never a redundant default", () => {
    const posts = buildPublishPosts(pack, [li, insta]);
    const withMedia = attachDeliveryMedia(
      posts,
      "/w/delivery-1920x1080@10000k.mp4",
      new Map([[95_000_000, "/w/delivery-1920x1080@2113k.mp4"]]),
    );
    expect(withMedia[0]!.videoPath).toBeUndefined();
    expect(withMedia[1]!.videoPath).toBe("/w/delivery-1920x1080@2113k.mp4");
    // The capped plan can land on the default file's name (fitted ≥ target
    // bitrate) — same file means no override, not a redundant one.
    const same = attachDeliveryMedia(posts, "/w/d.mp4", new Map([[95_000_000, "/w/d.mp4"]]));
    expect(same[1]!.videoPath).toBeUndefined();
  });
});

describe("runPublish delivery flow (via the deps seam — no ffmpeg, no Postiz)", () => {
  afterEach(() => vi.restoreAllMocks());

  const masterProbe: Probe = {
    duration: 320,
    width: 3840,
    height: 2160,
    fps: 30,
    hasAudio: true,
  };
  const receipt: PublishReceipt = {
    backend: "postiz",
    postIds: ["post-1"],
    publishedAt: "2026-08-29T12:00:00.000Z",
    when: { kind: "now" },
    targets: [],
  } as unknown as PublishReceipt;

  /** A workdir with the recorded out, the final mp4 and a pack on disk. */
  async function workdirWithRender(): Promise<{ dir: string; out: string }> {
    const dir = await mkdtemp(join(tmpdir(), "ossclip-pub-run-"));
    const out = join(dir, "final.mp4");
    await writeFile(out, "rendered");
    await writeFile(join(dir, "youtube-aaaaaaaa.json"), JSON.stringify(pack));
    await writeFile(
      join(dir, "command.json"),
      JSON.stringify({
        execPath: process.execPath,
        execArgv: [],
        script: join(dir, "recorded.cjs"),
        args: ["produce", "in.mp4"],
        cwd: dir,
        out,
      }),
    );
    return { dir, out };
  }

  function fakes(overrides: { targets?: PublishTarget[]; probe?: Probe } = {}) {
    const published: PublishRequest[] = [];
    const provider: PublishProvider = {
      name: "fake",
      listTargets: async () => overrides.targets ?? targets,
      publish: async (req) => {
        published.push(req);
        return receipt;
      },
    };
    const ensureCalls: Array<{ masterPath: string; sizeCapBytes: number | undefined }> = [];
    const deps = {
      provider,
      config: {
        postizUrl: "https://p.example.com",
        ffmpegPath: "ffmpeg-not-run",
        ffprobePath: "ffprobe-not-run",
      } as OssclipConfig,
      env: { [POSTIZ_API_KEY_ENV]: "k" } as NodeJS.ProcessEnv,
      probeVideo: async () => overrides.probe ?? masterProbe,
      ensureDelivery: async (
        _tools: unknown,
        workdir: string,
        masterPath: string,
        opts: { onStart?: (name: string) => void; sizeCapBytes?: number } = {},
      ) => {
        ensureCalls.push({ masterPath, sizeCapBytes: opts.sizeCapBytes });
        // The 3840×2160 320s master's two real plans: 10 Mbps default, and
        // 2113 kbps fitted under instagram's 95MB (fitBitrateKbps arithmetic).
        const name =
          opts.sizeCapBytes !== undefined
            ? "delivery-1920x1080@2113k.mp4"
            : "delivery-1920x1080@10000k.mp4";
        opts.onStart?.(name);
        return {
          path: join(workdir, name),
          encoded: true,
          probe: overrides.probe ?? masterProbe,
        };
      },
    };
    return { published, ensureCalls, deps };
  }

  it("a size-capped platform gets its own encode and carries it per post; the rest keep the default", async () => {
    const { dir } = await workdirWithRender();
    // Default targets include instagram (id "b") — its 95MB cap forms one
    // group beside the uncapped default encode.
    const { published, ensureCalls, deps } = fakes();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await runPublish(dir, { all: true, yes: true }, deps);
    expect(ensureCalls.map((c) => c.sizeCapBytes)).toEqual([undefined, 95_000_000]);
    expect(published[0]!.videoPath).toBe(join(dir, "delivery-1920x1080@10000k.mp4"));
    const mediaById = Object.fromEntries(
      published[0]!.posts.map((p) => [p.target.id, p.videoPath]),
    );
    expect(mediaById["b"]).toBe(join(dir, "delivery-1920x1080@2113k.mp4"));
    expect(mediaById["a"]).toBeUndefined();
    expect(mediaById["c"]).toBeUndefined();
    // The confirm summary named BOTH files before the "yes".
    const output = log.mock.calls.map((c) => c.join(" ")).join("\n");
    expect(output).toContain(
      "▸ upload: delivery-1920x1080@10000k-a48.mp4 (delivery encode, cached in workdir)",
    );
    expect(output).toContain(
      "▸ upload (instagram): delivery-1920x1080@2177k-a48.mp4 (delivery encode, cached in workdir)",
    );
  });

  it("an unattainable size cap drops the channel loudly before the confirm; the rest publish", async () => {
    const { dir } = await workdirWithRender();
    // 800s is under instagram's 900s duration cap, but its 95MB size cap
    // fits only ~730 kbps — below the 1000 kbps quality floor.
    const { published, ensureCalls, deps } = fakes({
      targets: [targets[0]!, targets[1]!],
      probe: { ...masterProbe, duration: 800 },
    });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await runPublish(dir, { all: true, yes: true }, deps);
    const output = log.mock.calls.map((c) => c.join(" ")).join("\n");
    expect(output).toContain(
      "▸ instagram needs ≤95MB but a 13:20 video fits only ~794 kbps — " +
        "skipping codewithahsan; publish it manually or shorten the cut",
    );
    expect(published[0]!.posts.map((p) => p.target.provider)).toEqual(["linkedin"]);
    // The dropped group never bought an encode — only the default ran.
    expect(ensureCalls.map((c) => c.sizeCapBytes)).toEqual([undefined]);
  });

  it("every channel size-unattainable aborts with a clear error — no encode, no upload", async () => {
    const { dir } = await workdirWithRender();
    const { published, ensureCalls, deps } = fakes({
      targets: [targets[1]!],
      probe: { ...masterProbe, duration: 800 },
    });
    vi.spyOn(console, "log").mockImplementation(() => {});
    await expect(runPublish(dir, { all: true, yes: true }, deps)).rejects.toThrow(
      /size cap is unattainable/,
    );
    expect(published).toHaveLength(0);
    expect(ensureCalls).toHaveLength(0);
  });

  it("over-cap targets are dropped loudly BEFORE upload; the rest still publish", async () => {
    const { dir } = await workdirWithRender();
    const mixed: PublishTarget[] = [
      { id: "t", provider: "threads", name: "Ahsan" },
      { id: "a", provider: "linkedin", name: "Ahsan" },
    ];
    // 320s vs Threads' 300s cap — the 2026-08-29 handoff's exact failure.
    const { published, deps } = fakes({ targets: mixed });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await runPublish(dir, { all: true, yes: true }, deps);
    const output = log.mock.calls.map((c) => c.join(" ")).join("\n");
    expect(output).toContain("▸ threads capped at 5:00, video is 5:20 — skipping Ahsan");
    expect(published).toHaveLength(1);
    expect(published[0]!.posts.map((p) => p.target.provider)).toEqual(["linkedin"]);
  });

  it("every target over its cap aborts with a clear error — no encode, no upload", async () => {
    const { dir } = await workdirWithRender();
    const only: PublishTarget[] = [{ id: "t", provider: "threads", name: "Ahsan" }];
    const { published, ensureCalls, deps } = fakes({ targets: only });
    vi.spyOn(console, "log").mockImplementation(() => {});
    await expect(runPublish(dir, { all: true, yes: true }, deps)).rejects.toThrow(
      /every selected channel refuses a 5:20 video/,
    );
    expect(published).toHaveLength(0);
    expect(ensureCalls).toHaveLength(0);
  });
});
