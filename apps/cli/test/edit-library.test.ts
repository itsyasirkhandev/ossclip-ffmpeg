import { afterEach, describe, expect, it } from "vite-plus/test";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startEditServer } from "../src/edit";
import {
  PNG,
  SHARED_RECENTS,
  SVG,
  fixtureWorkdir,
  postJson as post,
  writeLibrary,
} from "./edit-test-helpers";

let close: (() => void) | undefined;
afterEach(() => close?.());

async function boot(
  opts: { work?: string; lib?: string } = {},
): Promise<{ url: string; work: string; lib: string }> {
  const work = opts.work ?? (await fixtureWorkdir("ossclip-edit-lib-"));
  const lib = opts.lib ?? (await mkdtemp(join(tmpdir(), "ossclip-lib-")));
  const server = await startEditServer(work, {
    port: 0,
    recentDir: SHARED_RECENTS,
    loadCfg: () => ({}),
    libraryDir: lib,
  });
  close = server.close;
  return { url: server.url, work, lib };
}

describe("POST /api/library + GET /api/library", () => {
  it("POST base64 png → 201, file in library dir, GET /api/library lists it without paths", async () => {
    const { url, lib } = await boot();
    const res = await post(`${url}/api/library`, {
      name: "Google Developers Expert",
      aliases: ["GDE"],
      source: { data: PNG.toString("base64"), mimeType: "image/png" },
    });
    expect(res.status).toBe(201);
    const { entry } = await res.json();
    expect(entry).toEqual({
      id: "google-developers-expert",
      names: ["Google Developers Expert", "GDE"],
      kind: "logo",
      format: "png",
    });
    expect(readFileSync(join(lib, "google-developers-expert.png"))).toEqual(PNG);

    const listRes = await fetch(`${url}/api/library`);
    const text = await listRes.text();
    expect(JSON.parse(text).entries).toEqual([entry]);
    // Neither the library dir nor any absolute path rides along.
    expect(text).not.toContain(lib);
    expect(text).not.toMatch(/absPath|"file"/);
  });

  it('POST name "../../x" → file stays inside the library dir', async () => {
    const { url, lib } = await boot();
    const res = await post(`${url}/api/library`, {
      name: "../../x",
      source: { data: PNG.toString("base64"), mimeType: "image/png" },
    });
    expect(res.status).toBe(201);
    expect((await res.json()).entry.id).toBe("x");
    expect(readdirSync(lib).sort()).toEqual(["library.json", "x.png"]);
    expect(existsSync(join(lib, "..", "..", "x.png"))).toBe(false);
  });

  it("POST url: a non-http(s) url → 400", async () => {
    const { url } = await boot();
    const res = await post(`${url}/api/library`, {
      name: "X",
      source: { url: "file:///etc/passwd" },
    });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/http/);
  });

  it("errors never echo the library dir's absolute path", async () => {
    const { url, lib } = await boot();
    await writeFile(join(lib, "library.json"), "{ not json");
    const res = await post(`${url}/api/library`, {
      name: "X",
      source: { data: PNG.toString("base64"), mimeType: "image/png" },
    });
    expect(res.status).toBe(400);
    expect(await res.text()).not.toContain(lib);
  });
});

describe("content-type gate (ruling R14)", () => {
  /** A cross-site page's "simple" POST: text/plain, so no CORS preflight. */
  const simplePost = (url: string, body: unknown): Promise<Response> =>
    fetch(url, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify(body),
    });

  it("text/plain → 415 on the three POSTs, and nothing is written", async () => {
    const { url, work, lib } = await boot();
    await writeLibrary(lib, [{ id: "alpha", names: ["alpha"] }]);
    const before = readdirSync(lib).sort();
    const src = join(await mkdtemp(join(tmpdir(), "ossclip-src-")), "logo.png");
    await writeFile(src, PNG);
    const add = await simplePost(`${url}/api/library`, { name: "Stolen", source: { path: src } });
    expect(add.status).toBe(415);
    expect(typeof (await add.json()).error).toBe("string");
    expect((await simplePost(`${url}/api/overlays/stage`, { entryId: "alpha" })).status).toBe(415);
    expect((await simplePost(`${url}/api/overlays/match`, {})).status).toBe(415);
    expect(readdirSync(lib).sort()).toEqual(before);
    expect(existsSync(join(work, "library"))).toBe(false);
  });
});

describe("GET /api/library/file", () => {
  it("GET /api/library/file?id=unknown → 404", async () => {
    const { url } = await boot();
    const res = await fetch(`${url}/api/library/file?id=unknown`);
    expect(res.status).toBe(404);
    expect(
      await fetch(`${url}/api/library/file?id=..%2F..%2Fetc%2Fpasswd`).then((r) => r.status),
    ).toBe(404);
  });

  it("an svg is served as image/svg+xml under a sandbox CSP", async () => {
    const { url, lib } = await boot();
    await writeLibrary(lib, [{ id: "firebase", names: ["Firebase"], bytes: SVG, ext: "svg" }]);
    const res = await fetch(`${url}/api/library/file?id=firebase`);
    expect(res.headers.get("content-type")).toBe("image/svg+xml");
    expect(res.headers.get("content-security-policy")).toMatch(/sandbox/);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });
});
