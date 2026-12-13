import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadOverlayLibrary } from "@ossclip/core";
import { startEditServer } from "../src/edit";

const SAMPLE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 24 24"><path d="M2 2h20v20H2z"/></svg>';

function makeWorkdir(): { workdir: string; libraryDir: string; cleanup: () => void } {
  const root = mkdtempSync(join(tmpdir(), "ossclip-edit-iconify-"));
  const workdir = join(root, "work");
  const libraryDir = join(root, "library");
  mkdtempSync(join(root, "tmp-"));
  writeFileSync(join(root, "placeholder"), "");
  return {
    workdir: root,
    libraryDir,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

describe("edit server Iconify routes", () => {
  const cleanups: (() => Promise<void> | void)[] = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function bootServer(libraryFetch: typeof fetch) {
    const { workdir, libraryDir, cleanup } = makeWorkdir();
    writeFileSync(
      join(workdir, "render-props.json"),
      JSON.stringify({
        videoFileName: "mezzanine.mp4",
        spans: [{ srcIn: 0, srcOut: 5, outStart: 0 }],
        captionLines: [],
        sceneCues: [],
        settings: { width: 1080, height: 1920, fps: 30, crf: 23, preset: "fast" },
        outputDurationSec: 5,
      }),
    );
    const server = await startEditServer(workdir, {
      libraryDir,
      port: 0,
      open: false,
      libraryFetch,
    });
    cleanups.push(async () => {
      await server.close();
      cleanup();
    });
    return { baseUrl: server.url, libraryDir };
  }

  it("proxies /api/iconify/search and /api/iconify/svg with sandbox headers", async () => {
    const fakeFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/search?")) {
        return new Response(
          JSON.stringify({
            icons: ["logos:docker-icon"],
            total: 1,
            collections: { logos: { name: "SVG Logos", palette: true } },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(SAMPLE_SVG, {
        status: 200,
        headers: { "content-type": "image/svg+xml" },
      });
    }) as unknown as typeof fetch;

    const { baseUrl } = await bootServer(fakeFetch);

    const searchRes = await fetch(`${baseUrl}/api/iconify/search?q=docker&scope=logos`);
    expect(searchRes.status).toBe(200);
    const searchBody = (await searchRes.json()) as {
      icons: { id: string; displayName: string }[];
      total: number;
    };
    expect(searchBody.total).toBe(1);
    expect(searchBody.icons[0]).toMatchObject({ id: "logos:docker-icon", displayName: "Docker" });

    const svgRes = await fetch(`${baseUrl}/api/iconify/svg?id=logos:docker-icon`);
    expect(svgRes.status).toBe(200);
    expect(svgRes.headers.get("content-type")).toContain("image/svg+xml");
    expect(svgRes.headers.get("content-security-policy")).toContain("sandbox");
    expect(svgRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await svgRes.text()).toContain("<svg");

    const badRes = await fetch(`${baseUrl}/api/iconify/svg?id=../bad`);
    expect(badRes.status).toBe(400);
  });

  it("previews and adds an Iconify logo into the user library as SVG", async () => {
    const fakeFetch = vi.fn(
      async () => new Response(SAMPLE_SVG, { status: 200 }),
    ) as unknown as typeof fetch;
    const { baseUrl, libraryDir } = await bootServer(fakeFetch);

    const previewRes = await fetch(`${baseUrl}/api/library/preview`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        source: { iconify: { id: "simple-icons:stripe", color: "#FFFFFF" } },
      }),
    });
    expect(previewRes.status).toBe(200);
    const preview = (await previewRes.json()) as { format: string; mimeType: string; data: string };
    expect(preview.format).toBe("svg");
    expect(preview.mimeType).toBe("image/svg+xml");

    const addRes = await fetch(`${baseUrl}/api/library`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Stripe",
        kind: "logo",
        source: { iconify: { id: "simple-icons:stripe", color: "#FFFFFF" } },
      }),
    });
    expect(addRes.status).toBe(201);
    const added = (await addRes.json()) as {
      entry: { id: string; format: string; names: string[] };
    };
    expect(added.entry).toMatchObject({ id: "stripe", format: "svg", names: ["Stripe"] });
    expect(loadOverlayLibrary(libraryDir).entries.map((e) => e.id)).toEqual(["stripe"]);
  });

  it("updates and deletes library items via PATCH and DELETE /api/library/item", async () => {
    const fakeFetch = vi.fn(
      async () => new Response(SAMPLE_SVG, { status: 200 }),
    ) as unknown as typeof fetch;
    const { baseUrl, libraryDir } = await bootServer(fakeFetch);

    const addRes = await fetch(`${baseUrl}/api/library`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Stripe",
        kind: "logo",
        source: { iconify: { id: "simple-icons:stripe" } },
      }),
    });
    expect(addRes.status).toBe(201);

    const patchRes = await fetch(`${baseUrl}/api/library/item`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "stripe",
        name: "Stripe Payments",
        aliases: ["Stripe"],
        kind: "image",
        look: "card",
        sound: null,
      }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as {
      entry: { id: string; names: string[]; kind: string; look?: string; sound?: string | null };
    };
    expect(patched.entry).toMatchObject({
      id: "stripe",
      names: ["Stripe Payments", "Stripe"],
      kind: "image",
      look: "card",
      sound: null,
    });

    const delRes = await fetch(`${baseUrl}/api/library/item?id=stripe`, { method: "DELETE" });
    expect(delRes.status).toBe(200);
    expect(loadOverlayLibrary(libraryDir).entries).toEqual([]);

    const missingRes = await fetch(`${baseUrl}/api/library/item?id=stripe`, { method: "DELETE" });
    expect(missingRes.status).toBe(404);
  });
});
