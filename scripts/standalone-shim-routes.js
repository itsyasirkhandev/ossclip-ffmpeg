(function () {
  const shim = window.__ossclipShim;
  const { state, jsonRes, parseBody, emptyChunkSnapshot } = shim;
  const origFetch = window.fetch.bind(window);

  function resolveNewOverlaySourceUrl(source) {
    if (!source || typeof source !== "object") return "";
    if (source.data) {
      const s = String(source.data);
      return s.startsWith("data:") ? s : `data:${source.mimeType || "image/png"};base64,${s}`;
    }
    if (source.iconify && source.iconify.id) {
      return shim.buildIconifyCdnUrl(source.iconify.id, source.iconify.color);
    }
    return source.url ? String(source.url) : "";
  }

  function handleMediaRoute(pathname) {
    const rel = decodeURIComponent(pathname.slice("/media/".length));
    const file = shim.getLocalFile(rel);
    if (file) {
      const fallbackType = rel.endsWith(".wav") ? "audio/wav" : "application/octet-stream";
      return new Response(file, {
        status: 200,
        headers: { "Content-Type": file.type || fallbackType, "Content-Length": String(file.size) },
      });
    }
    if (rel === "audio.wav" && state.currentVideoBlob && state.currentVideoBlob.size <= 157286400) {
      return new Response(state.currentVideoBlob, {
        status: 200,
        headers: { "Content-Type": state.currentVideoBlob.type || "video/mp4" },
      });
    }
    if (state.customMediaAssets.has(rel)) return origFetch(state.customMediaAssets.get(rel));
    return new Response(null, { status: 404 });
  }

  function handleFrameBackground(init) {
    try {
      const body = parseBody(init);
      const clean = String(body.name || "image.png").replace(/[^a-zA-Z0-9._-]/g, "_");
      const safeName = `frame-bg-${Date.now()}-${clean}`;
      if (body.data) state.customMediaAssets.set(safeName, String(body.data));
      return jsonRes({ file: safeName });
    } catch (e) {
      return jsonRes({ error: String(e) }, 400);
    }
  }

  function mapIconifyEntry(id, collections) {
    const parts = String(id).split(":");
    const prefix = parts[0] || "";
    const name = parts[1] || id;
    const col = (collections && collections[prefix]) || {};
    return {
      id,
      prefix,
      name,
      displayName: name.replace(/[-_]+/g, " "),
      collectionName: col.name || prefix,
      hasPalette: Boolean(col.palette),
    };
  }

  async function handleIconifySearch(urlObj) {
    const q = (urlObj && urlObj.searchParams.get("q")) || "";
    const limit = (urlObj && urlObj.searchParams.get("limit")) || "36";
    try {
      const r = await origFetch(
        `https://api.iconify.design/search?query=${encodeURIComponent(q)}&limit=${encodeURIComponent(limit)}`,
      );
      if (r.ok) {
        const data = await r.json();
        const icons = (data.icons || []).map((id) => mapIconifyEntry(id, data.collections));
        return jsonRes({ icons, total: data.total || icons.length });
      }
    } catch {}
    return jsonRes({ icons: [], total: 0 });
  }

  function handleLibraryRoute(method, init) {
    if (method === "GET") return jsonRes({ entries: state.overlayLibrary });
    const body = parseBody(init);
    const id = "ov_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6);
    const assetUrl = resolveNewOverlaySourceUrl(body.source);
    const stagedRel = `library/${id}.png`;
    if (assetUrl) state.customMediaAssets.set(stagedRel, assetUrl);
    const entry = {
      id,
      name: body.name || "Custom Overlay",
      aliases: Array.isArray(body.aliases) ? body.aliases : [],
      kind: body.kind || "image",
      file: stagedRel,
      previewUrl: assetUrl || window.__ossclipResolveAsset(`/media/${stagedRel}`),
      width: 512,
      height: 512,
    };
    state.overlayLibrary.unshift(entry);
    return jsonRes({ entry });
  }

  function handleLibraryStage(init) {
    const body = parseBody(init);
    const entry = state.overlayLibrary.find((x) => x.id === body.entryId);
    if (!entry) return jsonRes({ error: "Overlay entry not found" }, 404);
    return jsonRes({
      entry: {
        id: entry.id,
        name: entry.name,
        kind: entry.kind || "image",
        file: entry.file,
        width: entry.width || 512,
        height: entry.height || 512,
      },
    });
  }

  function handleLibraryItem(method, urlObj, init) {
    if (method === "PATCH") {
      const body = parseBody(init);
      const entry = state.overlayLibrary.find((x) => x.id === body.id);
      if (entry) Object.assign(entry, body);
      return jsonRes({ entry: entry || body });
    }
    const id = urlObj ? urlObj.searchParams.get("id") : null;
    const idx = state.overlayLibrary.findIndex((x) => x.id === id);
    if (idx >= 0) state.overlayLibrary.splice(idx, 1);
    return jsonRes({ ok: true });
  }

  function addSfxSound(init) {
    const body = parseBody(init);
    const rel = `sfx/${body.id}${body.ext || ".mp3"}`;
    if (body.data) {
      const s = String(body.data);
      state.customMediaAssets.set(rel, s.startsWith("data:") ? s : `data:audio/mpeg;base64,${s}`);
    }
    const sound = {
      id: body.id,
      file: rel,
      whenToUse: body.whenToUse || "",
      tags: Array.isArray(body.tags) ? body.tags : [],
      gain: typeof body.gain === "number" ? body.gain : 0.9,
      builtIn: false,
    };
    state.sfxLibrary.push(sound);
    return jsonRes({ ok: true, sound });
  }

  function handleSfxLibrary(method, urlObj, init) {
    if (method === "GET") return jsonRes({ sounds: state.sfxLibrary });
    if (method === "POST") return addSfxSound(init);
    if (method === "PATCH") {
      const body = parseBody(init);
      const found = state.sfxLibrary.find((s) => s.id === body.id);
      if (found) Object.assign(found, body);
      return jsonRes({ ok: true });
    }
    const id = urlObj ? urlObj.searchParams.get("id") : null;
    const idx = state.sfxLibrary.findIndex((x) => x.id === id);
    if (idx >= 0) state.sfxLibrary.splice(idx, 1);
    return jsonRes({ ok: true });
  }

  function handleProduction() {
    if (!state.currentRenderProps) return jsonRes({ noWorkdir: true, recent: [] });
    return jsonRes({
      renderProps: state.currentRenderProps,
      overrides: state.currentOverrides,
      workdir: state.currentWorkdirName,
      videoFileName: state.currentRenderProps.videoFileName,
      canRender: true,
      defaultOutPath: "output-edited.mp4",
      recent: [],
    });
  }

  async function handleOverrides(init) {
    try {
      state.currentOverrides = shim.normalizeOverrides(parseBody(init));
      const wroteDisk = await shim.writeDiskFile("overrides.json", state.currentOverrides);
      if (wroteDisk) {
        shim.updateStatusBadge("Saved overrides.json directly to disk!");
        setTimeout(() => shim.updateStatusBadge(), 2200);
      } else {
        shim.updateStatusBadge();
      }
      return jsonRes({ ok: true, overrides: state.currentOverrides, savedToDisk: wroteDisk });
    } catch (e) {
      return jsonRes({ error: String(e) }, 400);
    }
  }

  async function handleFeedback(method, init) {
    if (method === "GET") return jsonRes({ comments: state.currentFeedback });
    const comment = Object.assign(
      {
        id: "fb_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7),
        status: "open",
        createdAt: new Date().toISOString(),
      },
      parseBody(init),
    );
    state.currentFeedback.push(comment);
    await shim.writeDiskFile("feedback.json", { comments: state.currentFeedback });
    shim.updateStatusBadge();
    return jsonRes({ comment });
  }

  async function handleFeedbackById(pathname, method, init) {
    const id = decodeURIComponent(pathname.slice("/api/feedback/".length));
    if (id === "apply" && method === "POST") {
      return jsonRes({
        ok: true,
        appliedCount: 0,
        resolvedIds: [],
        summary: "Click 'Copy JSON' in the top bar to export feedback notes and render locally.",
        provider: "local-stream-bridge",
      });
    }
    if (method === "PATCH") {
      const found = state.currentFeedback.find((c) => c.id === id);
      if (found) Object.assign(found, parseBody(init));
      await shim.writeDiskFile("feedback.json", { comments: state.currentFeedback });
      return jsonRes({ comment: found || { id, status: "open" } });
    }
    state.currentFeedback = state.currentFeedback.filter((c) => c.id !== id);
    await shim.writeDiskFile("feedback.json", { comments: state.currentFeedback });
    return jsonRes({ ok: true });
  }

  function openExportModalIfReady() {
    if (typeof window.__ossclipOpenExportModal === "function") window.__ossclipOpenExportModal();
  }

  const cliErr = (msg) => () => jsonRes({ ok: false, error: msg }, 400);
  const staticOk = (payload) => () => jsonRes(payload);

  const EXACT_ROUTES = {
    "/api/frame-background": (_, __, init) => handleFrameBackground(init),
    "/api/iconify/search": (_, urlObj) => handleIconifySearch(urlObj),
    "/api/library": (m, _, init) => handleLibraryRoute(m, init),
    "/api/library/preview": (_, __, init) =>
      jsonRes({
        previewUrl: resolveNewOverlaySourceUrl(parseBody(init).source),
        width: 512,
        height: 512,
        kind: "image",
      }),
    "/api/overlays/stage": (_, __, init) => handleLibraryStage(init),
    "/api/overlays/match": cliErr("AI overlay matching requires the local CLI server."),
    "/api/library/item": handleLibraryItem,
    "/api/sfx/library": handleSfxLibrary,
    "/api/production": handleProduction,
    "/api/overrides": (_, __, init) => handleOverrides(init),
    "/api/transcript": () =>
      state.currentTranscript ? jsonRes(state.currentTranscript) : new Response(null, { status: 404 }),
    "/api/retranscribe-range": cliErr(
      "Re-transcribe requires local Whisper CLI — export overrides.json and run ossclip locally.",
    ),
    "/api/feedback": (m, _, init) => handleFeedback(m, init),
    "/api/render": () => {
      openExportModalIfReady();
      return jsonRes({ ok: true, startedAt: Date.now() });
    },
    "/api/render/status": staticOk({
      running: false,
      exitCode: 0,
      lines: ["Export overrides.json from the top bar and run `ossclip render` locally."],
    }),
    "/api/pick-save-path": staticOk({ path: "output-edited.mp4" }),
    "/api/chunks": () => jsonRes(emptyChunkSnapshot(null)),
    "/api/chunks/stop": () => jsonRes(emptyChunkSnapshot(null)),
    "/api/chunks/priority": () => jsonRes(emptyChunkSnapshot(null)),
    "/api/chunks/start": () =>
      jsonRes(
        emptyChunkSnapshot(
          "Chunk rendering requires local FFmpeg — export overrides.json from the top bar and run ossclip locally.",
        ),
      ),
    "/api/chunks/stitch": () => {
      openExportModalIfReady();
      return jsonRes(
        { error: "Fast Export (FFmpeg stitch) runs locally — use the export modal to save overrides.json." },
        400,
      );
    },
    "/api/cover": staticOk({
      status: "unavailable",
      reason: "no-cover",
      provenance: null,
      outPath: null,
      imageUrl: null,
      cutlist: [],
    }),
    "/api/cover/preview": cliErr("Cover rendering requires the local ossclip CLI server."),
    "/api/cover/regenerate": cliErr("Cover rendering requires the local ossclip CLI server."),
    "/api/thumbnail": staticOk({
      status: "unavailable",
      reason: "no-thumbnail",
      concept: null,
      imageUrl: null,
      model: "local-cli",
      portrait: null,
    }),
    "/api/thumbnail/regenerate": cliErr("Thumbnail generation requires the local ossclip CLI server."),
    "/api/thumbnail/portrait": cliErr("Thumbnail generation requires the local ossclip CLI server."),
    "/api/youtube": staticOk({ available: false, reason: "no-pack", pack: null, mdPath: null }),
    "/api/youtube/generate": cliErr("YouTube pack generation requires the local ossclip CLI server."),
    "/api/publish": staticOk({
      configured: false,
      reachable: false,
      reason: "Publishing requires the local ossclip CLI server.",
      integrations: [],
      packAvailable: false,
      outPathExists: false,
      durationSec: null,
      receipt: null,
    }),
    "/api/publish/regenerate": cliErr("Publishing requires the local ossclip CLI server."),
    "/api/publish/progress": cliErr("Publishing requires the local ossclip CLI server."),
    "/api/fs": staticOk({ dir: "/", parent: null, entries: [] }),
    "/api/workdir": cliErr("Use 'Open Workdir' or 'Open Local Video' in the top bar to switch projects."),
    "/api/usage": staticOk({ usage: null, production: null }),
    "/api/cleanup": () => jsonRes({ cutlist: state.currentCleanup }),
    "/api/sfx/plan": staticOk({ sfx: null, words: null }),
    "/api/overlays/plan": staticOk({ overlays: null, words: null }),
    "/api/luts": staticOk({ items: [], issues: [], configGrade: null }),
  };

  function parseRequestMeta(input, init) {
    const urlStr = shim.resolveInputUrl(input);
    let urlObj = null;
    let pathname = urlStr;
    try {
      urlObj = new URL(urlStr, window.location.href);
      pathname = urlObj.pathname;
    } catch {}
    const method = ((init && init.method) || (input && input.method) || "GET").toUpperCase();
    return { urlObj, pathname, method };
  }

  window.fetch = async function (input, init) {
    const { urlObj, pathname, method } = parseRequestMeta(input, init);
    if (pathname.startsWith("/media/")) return handleMediaRoute(pathname);
    if (pathname.startsWith("/api/feedback/")) return handleFeedbackById(pathname, method, init);
    const handler = EXACT_ROUTES[pathname];
    if (handler) return handler(method, urlObj, init);
    if (pathname.startsWith("/api/")) return jsonRes({ ok: true });
    return origFetch(input, init);
  };
})();
