import { afterEach, describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startEditServer } from "../src/edit";
import { GIF, PNG, SHARED_RECENTS, SVG, fixtureWorkdir, postJson as post, writeLibrary } from "./edit-test-helpers";

let close: (() => void) | undefined;
afterEach(() => close?.());

async function boot(opts: { work?: string; lib?: string } = {}): Promise<{ url: string; work: string; lib: string }> {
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

  it("POST path to a local png → 201 (copied, never moved)", async () => {
    const { url, lib } = await boot();
    const src = join(await mkdtemp(join(tmpdir(), "ossclip-src-")), "logo.png");
    await writeFile(src, PNG);
    const res = await post(`${url}/api/library`, { name: "Clean Edit", source: { path: src } });
    expect(res.status).toBe(201);
    expect((await res.json()).entry.id).toBe("clean-edit");
    expect(existsSync(src)).toBe(true);
    expect(readFileSync(join(lib, "clean-edit.png"))).toEqual(PNG);
  });

  it("POST path to a text file → 400", async () => {
    const { url, lib } = await boot();
    const src = join(await mkdtemp(join(tmpdir(), "ossclip-src-")), "notes.png");
    await writeFile(src, "just some text, named like an image");
    const res = await post(`${url}/api/library`, { name: "Notes", source: { path: src } });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/not a supported image/);
    expect(readdirSync(lib)).toEqual([]);
  });

  it("POST a relative path or a directory → 400", async () => {
    const { url } = await boot();
    const rel = await post(`${url}/api/library`, { name: "X", source: { path: "logo.png" } });
    expect(rel.status).toBe(400);
    expect((await rel.json()).error).toMatch(/absolute/);
    const dir = await post(`${url}/api/library`, { name: "X", source: { path: tmpdir() } });
    expect(dir.status).toBe(400);
    expect((await dir.json()).error).toMatch(/not a file/);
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

  it("POST 21MB → 400", async () => {
    const { url, lib } = await boot();
    const big = Buffer.alloc(21 * 1024 * 1024);
    PNG.copy(big);
    const res = await post(`${url}/api/library`, {
      name: "Huge",
      source: { data: big.toString("base64"), mimeType: "image/png" },
    });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/20\.0 MB/);
    expect(readdirSync(lib)).toEqual([]);
  });

  it("POST path to a 21MB file → 400 before reading it", async () => {
    const { url } = await boot();
    const src = join(await mkdtemp(join(tmpdir(), "ossclip-src-")), "huge.png");
    await writeFile(src, Buffer.alloc(21 * 1024 * 1024));
    const res = await post(`${url}/api/library`, { name: "Huge", source: { path: src } });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/20\.0 MB/);
  });

  it("POST svg → 201 format svg", async () => {
    const { url } = await boot();
    const res = await post(`${url}/api/library`, {
      name: "Firebase",
      source: { data: SVG.toString("base64"), mimeType: "image/svg+xml" },
    });
    expect(res.status).toBe(201);
    expect((await res.json()).entry).toMatchObject({ id: "firebase", format: "svg", kind: "logo" });
  });

  it("POST a gif guesses kind gif", async () => {
    const { url } = await boot();
    const res = await post(`${url}/api/library`, {
      name: "Party",
      source: { data: GIF.toString("base64"), mimeType: "image/gif" },
    });
    expect(res.status).toBe(201);
    expect((await res.json()).entry).toMatchObject({ format: "gif", kind: "gif" });
  });

  it("POST url: a non-http(s) url → 400", async () => {
    const { url } = await boot();
    const res = await post(`${url}/api/library`, { name: "X", source: { url: "file:///etc/passwd" } });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/http/);
  });

  it("POST url: fetched once into the library through the injected fetch", async () => {
    const work = await fixtureWorkdir();
    const lib = await mkdtemp(join(tmpdir(), "ossclip-lib-"));
    const seen: string[] = [];
    const server = await startEditServer(work, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: () => ({}),
      libraryDir: lib,
      libraryFetch: (async (input: RequestInfo | URL) => {
        seen.push(String(input));
        return new Response(PNG);
      }) as typeof fetch,
    });
    close = server.close;
    const res = await post(`${server.url}/api/library`, {
      name: "Remote",
      source: { url: "https://example.com/logo.png" },
    });
    expect(res.status).toBe(201);
    expect(seen).toEqual(["https://example.com/logo.png"]);
    expect(readFileSync(join(lib, "remote.png"))).toEqual(PNG);
  });

  it("POST with a bad body → 400 with a readable message", async () => {
    const { url } = await boot();
    for (const body of [{}, { name: "", source: { path: "/x.png" } }, { name: "x".repeat(81), source: { path: "/x" } }]) {
      const res = await post(`${url}/api/library`, body);
      expect(res.status).toBe(400);
      expect(typeof (await res.json()).error).toBe("string");
    }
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
    fetch(url, { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify(body) });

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

  it("application/json with a charset parameter is accepted", async () => {
    const { url, lib } = await boot();
    const res = await fetch(`${url}/api/library`, {
      method: "POST",
      headers: { "content-type": "Application/JSON; charset=utf-8" },
      body: JSON.stringify({ name: "Ok", source: { data: PNG.toString("base64"), mimeType: "image/png" } }),
    });
    expect(res.status).toBe(201);
    expect(existsSync(join(lib, "ok.png"))).toBe(true);
  });
});

describe("GET /api/library/file", () => {
  it("GET /api/library/file?id=unknown → 404", async () => {
    const { url } = await boot();
    const res = await fetch(`${url}/api/library/file?id=unknown`);
    expect(res.status).toBe(404);
    expect(await fetch(`${url}/api/library/file?id=..%2F..%2Fetc%2Fpasswd`).then((r) => r.status)).toBe(404);
  });

  it(".gif served as image/gif", async () => {
    const { url, lib } = await boot();
    await writeLibrary(lib, [{ id: "party", names: ["party"], bytes: GIF, ext: "gif" }]);
    const res = await fetch(`${url}/api/library/file?id=party`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/gif");
    expect(Buffer.from(await res.arrayBuffer())).toEqual(GIF);
  });

  it("an svg is served as image/svg+xml under a sandbox CSP", async () => {
    const { url, lib } = await boot();
    await writeLibrary(lib, [{ id: "firebase", names: ["Firebase"], bytes: SVG, ext: "svg" }]);
    const res = await fetch(`${url}/api/library/file?id=firebase`);
    expect(res.headers.get("content-type")).toBe("image/svg+xml");
    expect(res.headers.get("content-security-policy")).toMatch(/sandbox/);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("the MIME type follows the sniffed format, not the extension", async () => {
    const { url, lib } = await boot();
    // A jpeg-extension file that is really a png: the bytes decide.
    await writeLibrary(lib, [{ id: "odd", names: ["odd"], bytes: PNG, ext: "jpg" }]);
    const res = await fetch(`${url}/api/library/file?id=odd`);
    expect(res.headers.get("content-type")).toBe("image/png");
  });
});



describe("POST /api/library/preview (tray preview before Add)", () => {
  /** A server whose URL fetches answer from `answer`, and record what was asked. */
  async function bootFetching(answer: (url: string) => Response): Promise<{ url: string; lib: string }> {
    const lib = await mkdtemp(join(tmpdir(), "ossclip-lib-"));
    const server = await startEditServer(await fixtureWorkdir(), {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: () => ({}),
      libraryDir: lib,
      libraryFetch: (async (input: RequestInfo | URL) => answer(String(input))) as typeof fetch,
    });
    close = server.close;
    return { url: server.url, lib };
  }

  it("a URL answers the exact bytes, their format and size, and writes nothing to the library", async () => {
    const { url, lib } = await bootFetching(() => new Response(PNG));
    const res = await post(`${url}/api/library/preview`, { source: { url: "https://example.com/logo.png" } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ format: "png", mimeType: "image/png", bytes: PNG.length });
    expect(Buffer.from(body.data, "base64")).toEqual(PNG);
    expect(readdirSync(lib)).toEqual([]);
  });

  it("a URL that answers a web page is refused in words that say so", async () => {
    const { url } = await bootFetching(() => new Response("<!DOCTYPE html><html><body>File:N8n.png</body></html>"));
    const res = await post(`${url}/api/library/preview`, { source: { url: "https://commons.wikimedia.org/x" } });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("that URL returned a web page, not an image");
  });

  it("an HTTP error from the URL is refused with the status, not as a 500", async () => {
    const { url } = await bootFetching(() => new Response("nope", { status: 404 }));
    const res = await post(`${url}/api/library/preview`, { source: { url: "https://example.com/gone.png" } });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("404");
  });

  it("a path to a file that is not an image is refused", async () => {
    const { url, work } = await boot();
    const res = await post(`${url}/api/library/preview`, { source: { path: join(work, "render-props.json") } });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("not a supported image");
  });

  it("a relative path is refused exactly as Add refuses it", async () => {
    const { url } = await boot();
    const res = await post(`${url}/api/library/preview`, { source: { path: "logo.png" } });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("absolute");
  });

  it("a dropped file's bytes are sniffed, not its claimed type: an SVG comes back as image/svg+xml", async () => {
    const { url } = await boot();
    const res = await post(`${url}/api/library/preview`, {
      source: { data: SVG.toString("base64"), mimeType: "image/png" },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ format: "svg", mimeType: "image/svg+xml", bytes: SVG.length });
  });

  it("refuses a candidate source: the logo popover already shows its own thumbnails", async () => {
    const { url } = await boot();
    const res = await post(`${url}/api/library/preview`, { source: { candidate: { suggestion: "x", n: 0 } } });
    expect(res.status).toBe(400);
  });
});
