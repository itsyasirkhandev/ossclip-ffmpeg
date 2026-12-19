(function () {
  const cfg = window.__OSSCLIP_STANDALONE__ || {};
  const DEMO_RENDER_PROPS = cfg.renderProps || null;
  const DEMO_TRANSCRIPT = cfg.transcript || null;
  const DEMO_VIDEO_B64 = cfg.videoBase64 || "";
  const WALLPAPER_ASSETS = cfg.wallpapers || {};
  const EMPTY_OVERRIDES = cfg.emptyOverrides || {
    theme: {},
    scenes: {},
    captions: {},
    captionWordsHidden: {},
    captionRangeEdits: [],
    captionLineTiming: {},
    captionLineWindows: {},
    splits: [],
    cuts: [],
    cleanup: { reasons: {}, kept: [], dismissed: [] },
    redactions: [],
  };
  const DEFAULT_THEME = cfg.defaultTheme || {
    bg: "#0B0B0E",
    fg: "#FFFFFF",
    accent: "#FFE14D",
    muted: "#9A9AA3",
    cardBg: "#15151B",
    cardBorder: "#2A2A33",
    danger: "#FF5C5C",
    radiusPx: 24,
    fontDisplay: "'Inter', 'Helvetica Neue', 'Arial Black', Arial, sans-serif",
    fontMono: "'SF Mono', 'Cascadia Code', Consolas, monospace",
  };

  const customMediaAssets = new Map();
  const overlayLibrary = [];
  const sfxLibrary = [];

  function normalizeOverrides(raw) {
    const base = JSON.parse(JSON.stringify(EMPTY_OVERRIDES));
    if (!raw || typeof raw !== "object") return base;
    return Object.assign(base, raw, {
      theme: Object.assign({}, base.theme, raw.theme || {}),
      scenes: Object.assign({}, base.scenes, raw.scenes || {}),
      captions: Object.assign({}, base.captions, raw.captions || {}),
      captionWordsHidden: Object.assign({}, base.captionWordsHidden, raw.captionWordsHidden || {}),
      captionRangeEdits: Array.isArray(raw.captionRangeEdits) ? raw.captionRangeEdits : [],
      captionLineTiming: Object.assign({}, base.captionLineTiming, raw.captionLineTiming || {}),
      captionLineWindows: Object.assign({}, base.captionLineWindows, raw.captionLineWindows || {}),
      splits: Array.isArray(raw.splits) ? raw.splits : [],
      cuts: Array.isArray(raw.cuts) ? raw.cuts : [],
      cleanup: Object.assign({}, base.cleanup, raw.cleanup || {}),
      redactions: Array.isArray(raw.redactions) ? raw.redactions : [],
    });
  }

  function b64ToBlob(b64, mime) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "";
    const units = ["B", "KB", "MB", "GB", "TB"];
    let i = 0;
    let n = bytes;
    while (n >= 1024 && i < units.length - 1) {
      n /= 1024;
      i++;
    }
    return `${n.toFixed(i >= 2 ? 2 : 0)} ${units[i]}`;
  }

  function formatDur(sec) {
    if (!Number.isFinite(sec) || sec <= 0) return "0:00";
    const s = Math.floor(sec % 60);
    const m = Math.floor((sec / 60) % 60);
    const h = Math.floor(sec / 3600);
    const pad = (x) => String(x).padStart(2, "0");
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  }

  function probeVideoMetadata(blobUrl) {
    return new Promise((resolve, reject) => {
      const v = document.createElement("video");
      v.preload = "metadata";
      v.muted = true;
      v.onloadedmetadata = () => {
        resolve({
          duration: Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 10,
          width: v.videoWidth || 1920,
          height: v.videoHeight || 1080,
        });
        v.src = "";
      };
      v.onerror = () =>
        reject(new Error("Browser could not decode video metadata (ensure H.264/MP4 or WebM)."));
      v.src = blobUrl;
    });
  }

  const localFiles = new Map();
  const localBlobUrls = new Map();
  let activeDirHandle = null;
  let currentWorkdirName = cfg.workdirName || "standalone";
  let currentSourceLabel = cfg.sourceLabel || "No video loaded";
  let currentVideoBlob = DEMO_VIDEO_B64 ? b64ToBlob(DEMO_VIDEO_B64, "video/mp4") : null;
  let currentVideoUrl = currentVideoBlob ? URL.createObjectURL(currentVideoBlob) : "";
  let currentRenderProps = DEMO_RENDER_PROPS
    ? Object.assign(
        {},
        DEMO_RENDER_PROPS,
        currentVideoUrl ? { videoFileName: currentVideoUrl } : {},
      )
    : null;
  let currentTranscript = DEMO_TRANSCRIPT;
  let currentOverrides = normalizeOverrides(cfg.overrides || null);
  let currentFeedback = [];
  let currentCleanup = [];

  function revokeOldBlobUrls() {
    for (const url of localBlobUrls.values()) {
      try {
        URL.revokeObjectURL(url);
      } catch {}
    }
    localBlobUrls.clear();
  }

  function getLocalFile(relPath) {
    const clean = String(relPath || "").replace(/^\/+/, "");
    return localFiles.get(clean) || localFiles.get(clean.toLowerCase()) || null;
  }

  function getLocalBlobUrl(relPath) {
    const clean = String(relPath || "").replace(/^\/+/, "");
    if (localBlobUrls.has(clean)) return localBlobUrls.get(clean);
    const file = getLocalFile(clean);
    if (!file) return null;
    const url = URL.createObjectURL(file);
    localBlobUrls.set(clean, url);
    return url;
  }

  function buildIconifyCdnUrl(id, color) {
    const [prefix, name] = String(id || "").split(":");
    if (!prefix || !name) return "";
    const qs = color ? `?color=${encodeURIComponent(color)}` : "";
    return `https://api.iconify.design/${encodeURIComponent(prefix)}/${encodeURIComponent(name)}.svg${qs}`;
  }

  window.__ossclipResolveAsset = function (path) {
    if (!path) return path;
    if (/^(?:https?|blob|data):/.test(path)) return path;
    const norm = path.startsWith("/") ? path : "/" + path;
    if (WALLPAPER_ASSETS[norm]) return WALLPAPER_ASSETS[norm];
    if (norm.startsWith("/api/iconify/svg")) {
      try {
        const u = new URL(norm, "http://local");
        return buildIconifyCdnUrl(u.searchParams.get("id"), u.searchParams.get("color"));
      } catch {
        return path;
      }
    }
    if (norm.startsWith("/api/library/file")) {
      try {
        const u = new URL(norm, "http://local");
        const id = u.searchParams.get("id");
        const entry = overlayLibrary.find((x) => x.id === id);
        if (entry) {
          if (entry.previewUrl) return entry.previewUrl;
          if (entry.file && customMediaAssets.has(entry.file)) {
            return customMediaAssets.get(entry.file);
          }
        }
      } catch {}
      return path;
    }
    if (norm.startsWith("/api/sfx/audio")) {
      try {
        const u = new URL(norm, "http://local");
        const id = u.searchParams.get("id");
        const snd = sfxLibrary.find((s) => s.id === id);
        if (snd && snd.file && customMediaAssets.has(snd.file)) {
          return customMediaAssets.get(snd.file);
        }
      } catch {}
      return path;
    }
    if (norm.startsWith("/media/")) {
      const rel = norm.slice("/media/".length);
      if (customMediaAssets.has(rel)) return customMediaAssets.get(rel);
      const localUrl = getLocalBlobUrl(rel);
      if (localUrl) return localUrl;
    }
    return path;
  };

  function rewritePropsMediaUrls(props, fallbackVideoUrl) {
    const out = JSON.parse(JSON.stringify(props));
    if (out.videoFileName && !/^(?:https?|blob|data):/.test(out.videoFileName)) {
      const mapped = getLocalBlobUrl(out.videoFileName);
      out.videoFileName = mapped || fallbackVideoUrl;
    } else if (!out.videoFileName) {
      out.videoFileName = fallbackVideoUrl;
    }
    if (
      out.coverInVideo &&
      out.coverInVideo.fileName &&
      !/^(?:https?|blob|data):/.test(out.coverInVideo.fileName)
    ) {
      const mapped = getLocalBlobUrl(out.coverInVideo.fileName);
      if (mapped) out.coverInVideo.fileName = mapped;
    }
    return out;
  }

  function triggerEditorReload() {
    updateStatusBadge();
    window.dispatchEvent(new Event("ossclip:reload-production"));
  }

  async function writeDiskFile(filename, jsonObj) {
    if (!activeDirHandle) return false;
    try {
      const fh = await activeDirHandle.getFileHandle(filename, { create: true });
      const writable = await fh.createWritable();
      await writable.write(JSON.stringify(jsonObj, null, 2));
      await writable.close();
      return true;
    } catch {
      return false;
    }
  }

  function jsonRes(data, status = 200) {
    return new Response(JSON.stringify(data), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }

  function countEdits(doc) {
    let n = 0;
    n += Object.keys(doc.scenes || {}).length;
    n += Object.keys(doc.captions || {}).length;
    n += Object.keys(doc.captionWordsHidden || {}).length;
    n += (doc.captionRangeEdits || []).length;
    n += (doc.splits || []).length;
    n += (doc.cuts || []).length;
    n += (doc.redactions || []).length;
    n += Object.keys(doc.theme || {}).length;
    if (doc.frameStyle) n += 1;
    if (doc.colorGrade !== undefined) n += 1;
    if (
      doc.overlays &&
      (Object.keys(doc.overlays.edits || {}).length || (doc.overlays.added || []).length)
    ) {
      n += 1;
    }
    return n;
  }

  function updateStatusBadge(flashText) {
    const el = document.getElementById("ossclip-stream-status");
    if (!el) return;
    if (flashText) {
      el.textContent = flashText;
      return;
    }
    const editsCount = countEdits(currentOverrides);
    const rw = activeDirHandle ? "Disk R/W" : "Disk Stream";
    el.textContent = `${rw} • ${currentSourceLabel} • ${editsCount} edit(s)`;
  }

  function resolveNewOverlaySourceUrl(source) {
    if (!source || typeof source !== "object") return "";
    if (source.data) {
      return String(source.data).startsWith("data:")
        ? source.data
        : `data:${source.mimeType || "image/png"};base64,${source.data}`;
    }
    if (source.iconify && source.iconify.id) {
      return buildIconifyCdnUrl(source.iconify.id, source.iconify.color);
    }
    if (source.url) return String(source.url);
    return "";
  }

  function emptyChunkSnapshot(lastError = null) {
    return {
      manifest: null,
      running: false,
      playheadSec: 0,
      readyCount: 0,
      totalCount: 0,
      activeChunkId: null,
      lastError,
      stitchedOutPath: null,
    };
  }

  function parseBody(init) {
    if (!init || typeof init.body !== "string") return {};
    return JSON.parse(init.body);
  }

  function resolveInputUrl(input) {
    if (typeof input === "string") return input;
    if (input instanceof URL) return input.href;
    if (input && typeof input.url === "string") return input.url;
    return "";
  }

  const origFetch = window.fetch.bind(window);
  window.fetch = async function (input, init) {
    const urlStr = resolveInputUrl(input);
    let urlObj = null;
    let pathname = urlStr;
    try {
      urlObj = new URL(urlStr, window.location.href);
      pathname = urlObj.pathname;
    } catch {}
    const method = (
      (init && init.method) ||
      (typeof input !== "string" && input && input.method) ||
      "GET"
    ).toUpperCase();

    if (pathname.startsWith("/media/")) {
      const rel = decodeURIComponent(pathname.slice("/media/".length));
      const file = getLocalFile(rel);
      if (file) {
        return new Response(file, {
          status: 200,
          headers: {
            "Content-Type":
              file.type || (rel.endsWith(".wav") ? "audio/wav" : "application/octet-stream"),
            "Content-Length": String(file.size),
          },
        });
      }
      if (rel === "audio.wav" && currentVideoBlob && currentVideoBlob.size <= 150 * 1024 * 1024) {
        return new Response(currentVideoBlob, {
          status: 200,
          headers: { "Content-Type": currentVideoBlob.type || "video/mp4" },
        });
      }
      if (customMediaAssets.has(rel)) {
        return origFetch(customMediaAssets.get(rel));
      }
      return new Response(null, { status: 404 });
    }

    if (pathname === "/api/frame-background" && method === "POST") {
      try {
        const body = parseBody(init);
        const safeName =
          "frame-bg-" +
          Date.now() +
          "-" +
          String(body.name || "image.png").replace(/[^a-zA-Z0-9._-]/g, "_");
        if (body.data) customMediaAssets.set(safeName, String(body.data));
        return jsonRes({ file: safeName });
      } catch (e) {
        return jsonRes({ error: String(e) }, 400);
      }
    }

    if (pathname === "/api/iconify/search") {
      const q = urlObj ? urlObj.searchParams.get("q") || "" : "";
      const limit = urlObj ? urlObj.searchParams.get("limit") || "36" : "36";
      try {
        const r = await origFetch(
          `https://api.iconify.design/search?query=${encodeURIComponent(q)}&limit=${encodeURIComponent(limit)}`,
        );
        if (r.ok) {
          const data = await r.json();
          const icons = (data.icons || []).map((id) => {
            const [prefix, name] = String(id).split(":");
            const col = (data.collections && data.collections[prefix]) || {};
            return {
              id,
              prefix: prefix || "",
              name: name || id,
              displayName: (name || id).replace(/[-_]+/g, " "),
              collectionName: col.name || prefix || "",
              hasPalette: Boolean(col.palette),
            };
          });
          return jsonRes({ icons, total: data.total || icons.length });
        }
      } catch {}
      return jsonRes({ icons: [], total: 0 });
    }

    if (pathname === "/api/library") {
      if (method === "GET") return jsonRes({ entries: overlayLibrary });
      if (method === "POST") {
        const body = parseBody(init);
        const id = "ov_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6);
        const assetUrl = resolveNewOverlaySourceUrl(body.source);
        const stagedRel = `library/${id}.png`;
        if (assetUrl) customMediaAssets.set(stagedRel, assetUrl);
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
        overlayLibrary.unshift(entry);
        return jsonRes({ entry });
      }
    }

    if (pathname === "/api/library/preview" && method === "POST") {
      const body = parseBody(init);
      const url = resolveNewOverlaySourceUrl(body.source);
      return jsonRes({ previewUrl: url, width: 512, height: 512, kind: "image" });
    }

    if (pathname === "/api/overlays/stage" && method === "POST") {
      const body = parseBody(init);
      const entry = overlayLibrary.find((x) => x.id === body.entryId);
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

    if (pathname === "/api/overlays/match" && method === "POST") {
      return jsonRes({ error: "AI overlay matching requires the local CLI server." }, 400);
    }

    if (pathname === "/api/library/item") {
      if (method === "PATCH") {
        const body = parseBody(init);
        const entry = overlayLibrary.find((x) => x.id === body.id);
        if (entry) Object.assign(entry, body);
        return jsonRes({ entry: entry || body });
      }
      if (method === "DELETE") {
        const id = urlObj ? urlObj.searchParams.get("id") : null;
        const idx = overlayLibrary.findIndex((x) => x.id === id);
        if (idx >= 0) overlayLibrary.splice(idx, 1);
        return jsonRes({ ok: true });
      }
    }

    if (pathname === "/api/sfx/library") {
      if (method === "GET") return jsonRes({ sounds: sfxLibrary });
      if (method === "POST") {
        const body = parseBody(init);
        const ext = body.ext || ".mp3";
        const rel = `sfx/${body.id}${ext}`;
        if (body.data) {
          const dataUrl = String(body.data).startsWith("data:")
            ? body.data
            : `data:audio/mpeg;base64,${body.data}`;
          customMediaAssets.set(rel, dataUrl);
        }
        const sound = {
          id: body.id,
          file: rel,
          whenToUse: body.whenToUse || "",
          tags: Array.isArray(body.tags) ? body.tags : [],
          gain: typeof body.gain === "number" ? body.gain : 0.9,
          builtIn: false,
        };
        sfxLibrary.push(sound);
        return jsonRes({ ok: true, sound });
      }
      if (method === "PATCH") {
        const body = parseBody(init);
        const found = sfxLibrary.find((s) => s.id === body.id);
        if (found) Object.assign(found, body);
        return jsonRes({ ok: true });
      }
      if (method === "DELETE") {
        const id = urlObj ? urlObj.searchParams.get("id") : null;
        const idx = sfxLibrary.findIndex((s) => s.id === id);
        if (idx >= 0) sfxLibrary.splice(idx, 1);
        return jsonRes({ ok: true });
      }
    }

    if (pathname === "/api/production") {
      if (!currentRenderProps) {
        return jsonRes({ noWorkdir: true, recent: [] });
      }
      return jsonRes({
        renderProps: currentRenderProps,
        overrides: currentOverrides,
        workdir: currentWorkdirName,
        videoFileName: currentRenderProps.videoFileName,
        canRender: true,
        defaultOutPath: "output-edited.mp4",
        recent: [],
      });
    }

    if (pathname === "/api/overrides" && (method === "PUT" || method === "POST")) {
      try {
        const body = parseBody(init);
        currentOverrides = normalizeOverrides(body);
        const wroteDisk = await writeDiskFile("overrides.json", currentOverrides);
        if (wroteDisk) {
          updateStatusBadge("Saved overrides.json directly to disk!");
          setTimeout(() => updateStatusBadge(), 2200);
        } else {
          updateStatusBadge();
        }
        return jsonRes({ ok: true, overrides: currentOverrides, savedToDisk: wroteDisk });
      } catch (e) {
        return jsonRes({ error: String(e) }, 400);
      }
    }

    if (pathname === "/api/transcript") {
      if (currentTranscript) return jsonRes(currentTranscript);
      return new Response(null, { status: 404 });
    }

    if (pathname === "/api/retranscribe-range" && method === "POST") {
      return jsonRes(
        {
          error:
            "Re-transcribe requires local Whisper CLI — export overrides.json and run ossclip locally.",
        },
        400,
      );
    }

    if (pathname === "/api/feedback") {
      if (method === "GET") return jsonRes({ comments: currentFeedback });
      if (method === "POST") {
        const body = parseBody(init);
        const comment = Object.assign(
          {
            id: "fb_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7),
            status: "open",
            createdAt: new Date().toISOString(),
          },
          body,
        );
        currentFeedback.push(comment);
        await writeDiskFile("feedback.json", { comments: currentFeedback });
        updateStatusBadge();
        return jsonRes({ comment });
      }
    }

    if (pathname.startsWith("/api/feedback/")) {
      const id = decodeURIComponent(pathname.slice("/api/feedback/".length));
      if (id === "apply" && method === "POST") {
        return jsonRes({
          ok: true,
          appliedCount: 0,
          resolvedIds: [],
          summary:
            "Click 'Copy JSON' in the top bar and paste into your AI agent to apply feedback notes and render.",
          provider: "local-stream-bridge",
        });
      }
      if (method === "PATCH") {
        const body = parseBody(init);
        const found = currentFeedback.find((c) => c.id === id);
        if (found) Object.assign(found, body);
        await writeDiskFile("feedback.json", { comments: currentFeedback });
        return jsonRes({ comment: found || { id, status: "open" } });
      }
      if (method === "DELETE") {
        currentFeedback = currentFeedback.filter((c) => c.id !== id);
        await writeDiskFile("feedback.json", { comments: currentFeedback });
        return jsonRes({ ok: true });
      }
    }

    if (pathname === "/api/render" && method === "POST") {
      if (typeof window.__ossclipOpenExportModal === "function") window.__ossclipOpenExportModal();
      return jsonRes({ ok: true, startedAt: Date.now() });
    }
    if (pathname === "/api/render/status") {
      return jsonRes({
        running: false,
        exitCode: 0,
        lines: ["Export overrides.json from the top bar and run `ossclip render` locally."],
      });
    }
    if (pathname === "/api/pick-save-path") return jsonRes({ path: "output-edited.mp4" });
    if (
      pathname === "/api/chunks" ||
      pathname === "/api/chunks/stop" ||
      pathname === "/api/chunks/priority"
    ) {
      return jsonRes(emptyChunkSnapshot(null));
    }
    if (pathname === "/api/chunks/start") {
      return jsonRes(
        emptyChunkSnapshot(
          "Chunk rendering requires local FFmpeg — export overrides.json from the top bar and run ossclip locally.",
        ),
      );
    }
    if (pathname === "/api/chunks/stitch") {
      if (typeof window.__ossclipOpenExportModal === "function") window.__ossclipOpenExportModal();
      return jsonRes(
        {
          error:
            "Fast Export (FFmpeg stitch) runs locally — use the export modal to save overrides.json.",
        },
        400,
      );
    }

    if (pathname === "/api/cover") {
      return jsonRes({
        status: "unavailable",
        reason: "no-cover",
        provenance: null,
        outPath: null,
        imageUrl: null,
        cutlist: [],
      });
    }
    if (pathname === "/api/cover/preview" || pathname === "/api/cover/regenerate") {
      return jsonRes(
        { ok: false, error: "Cover rendering requires the local ossclip CLI server." },
        400,
      );
    }
    if (pathname === "/api/thumbnail") {
      return jsonRes({
        status: "unavailable",
        reason: "no-thumbnail",
        concept: null,
        imageUrl: null,
        model: "local-cli",
        portrait: null,
      });
    }
    if (pathname === "/api/thumbnail/regenerate" || pathname === "/api/thumbnail/portrait") {
      return jsonRes(
        { ok: false, error: "Thumbnail generation requires the local ossclip CLI server." },
        400,
      );
    }
    if (pathname === "/api/youtube") {
      return jsonRes({ available: false, reason: "no-pack", pack: null, mdPath: null });
    }
    if (pathname === "/api/youtube/generate") {
      return jsonRes(
        { ok: false, error: "YouTube pack generation requires the local ossclip CLI server." },
        400,
      );
    }
    if (pathname === "/api/publish") {
      return jsonRes({
        configured: false,
        reachable: false,
        reason: "Publishing requires the local ossclip CLI server.",
        integrations: [],
        packAvailable: false,
        outPathExists: false,
        durationSec: null,
        receipt: null,
      });
    }
    if (pathname === "/api/publish/regenerate" || pathname === "/api/publish/progress") {
      return jsonRes(
        { ok: false, error: "Publishing requires the local ossclip CLI server." },
        400,
      );
    }
    if (pathname === "/api/fs") return jsonRes({ dir: "/", parent: null, entries: [] });
    if (pathname === "/api/workdir") {
      return jsonRes(
        { error: "Use 'Open Workdir' or 'Open Local Video' in the top bar to switch projects." },
        400,
      );
    }

    if (pathname === "/api/usage") return jsonRes({ usage: null, production: null });
    if (pathname === "/api/cleanup") return jsonRes({ cutlist: currentCleanup });
    if (pathname === "/api/sfx/plan") return jsonRes({ sfx: null, words: null });
    if (pathname === "/api/overlays/plan") return jsonRes({ overlays: null, words: null });
    if (pathname === "/api/luts") return jsonRes({ items: [], issues: [], configGrade: null });
    if (pathname.startsWith("/api/")) return jsonRes({ ok: true });

    return origFetch(input, init);
  };

  async function loadSingleLocalVideo(file) {
    updateStatusBadge(`Probing ${file.name} (${formatBytes(file.size)})...`);
    const blobUrl = URL.createObjectURL(file);
    try {
      const meta = await probeVideoMetadata(blobUrl);
      revokeOldBlobUrls();
      localFiles.clear();
      activeDirHandle = null;
      localFiles.set(file.name, file);
      localFiles.set(file.name.toLowerCase(), file);
      localBlobUrls.set(file.name, blobUrl);
      currentVideoBlob = file;
      currentVideoUrl = blobUrl;
      currentWorkdirName = `local-video: ${file.name}`;
      currentSourceLabel = `${file.name} (${formatDur(meta.duration)} • ${meta.width}×${meta.height} • ${formatBytes(file.size)})`;
      currentRenderProps = {
        videoFileName: blobUrl,
        spans: [{ srcIn: 0, srcOut: meta.duration, outIn: 0, outOut: meta.duration }],
        captionLines: [],
        sceneCues: [],
        baseSceneCues: [],
        theme: DEFAULT_THEME,
        settings: { width: meta.width, height: meta.height, fps: 30 },
        outputDurationSec: meta.duration,
        zoomPlan: [],
        sourceTextRegions: [],
      };
      currentTranscript = null;
      currentOverrides = normalizeOverrides(null);
      currentFeedback = [];
      currentCleanup = [];
      triggerEditorReload();
    } catch (err) {
      URL.revokeObjectURL(blobUrl);
      updateStatusBadge();
      alert(err.message || String(err));
    }
  }

  async function loadLocalWorkdirFromEntries(dirName, fileEntries, dirHandle) {
    updateStatusBadge(`Indexing ${dirName}...`);
    revokeOldBlobUrls();
    localFiles.clear();
    activeDirHandle = dirHandle || null;

    let firstVideoFile = null;
    for (const { relPath, file } of fileEntries) {
      const clean = relPath.replace(/^\/+/, "");
      localFiles.set(clean, file);
      localFiles.set(clean.toLowerCase(), file);
      if (!firstVideoFile && /\.(mp4|mov|webm|m4v)$/i.test(clean)) {
        firstVideoFile = { relPath: clean, file };
      }
    }

    const propsFile = getLocalFile("render-props.json");
    if (!propsFile) {
      if (firstVideoFile) {
        await loadSingleLocalVideo(firstVideoFile.file);
        return;
      }
      updateStatusBadge();
      alert("No render-props.json or video file found in that folder.");
      return;
    }

    const rawProps = JSON.parse(await propsFile.text());
    const videoRel =
      rawProps.videoFileName || (firstVideoFile ? firstVideoFile.relPath : "mezzanine.mp4");
    const videoFile = getLocalFile(videoRel) || (firstVideoFile ? firstVideoFile.file : null);
    if (!videoFile) {
      updateStatusBadge();
      alert(`Found render-props.json, but video file "${videoRel}" is missing in this folder.`);
      return;
    }

    const videoBlobUrl = URL.createObjectURL(videoFile);
    localBlobUrls.set(videoRel, videoBlobUrl);
    currentVideoBlob = videoFile;
    currentVideoUrl = videoBlobUrl;
    currentRenderProps = rewritePropsMediaUrls(rawProps, videoBlobUrl);
    currentWorkdirName = dirName;

    const dur =
      currentRenderProps.outputDurationSec || (currentRenderProps.spans?.[0]?.outOut ?? 0);
    const w = currentRenderProps.settings?.width || "?";
    const h = currentRenderProps.settings?.height || "?";
    currentSourceLabel = `${dirName} (${formatDur(dur)} • ${w}×${h} • ${formatBytes(videoFile.size)})`;

    const ovFile = getLocalFile("overrides.json");
    currentOverrides = ovFile
      ? normalizeOverrides(JSON.parse(await ovFile.text()))
      : normalizeOverrides(null);

    const trFile = getLocalFile("transcript.json");
    if (trFile) {
      currentTranscript = JSON.parse(await trFile.text());
    } else if (Array.isArray(currentRenderProps.captionLines)) {
      const words = [];
      for (const line of currentRenderProps.captionLines) {
        for (const wd of line.words || [])
          words.push({ text: wd.text, start: wd.start, end: wd.end });
      }
      currentTranscript = words.length ? { language: "en", words } : null;
    } else {
      currentTranscript = null;
    }

    const fbFile = getLocalFile("feedback.json");
    if (fbFile) {
      try {
        const parsed = JSON.parse(await fbFile.text());
        currentFeedback = Array.isArray(parsed) ? parsed : parsed.comments || [];
      } catch {
        currentFeedback = [];
      }
    } else {
      currentFeedback = [];
    }

    triggerEditorReload();
  }

  async function readDirectoryHandleRecursive(dirHandle, prefix = "") {
    const entries = [];
    for await (const [name, handle] of dirHandle.entries()) {
      const rel = prefix ? `${prefix}/${name}` : name;
      if (handle.kind === "file") {
        entries.push({ relPath: rel, file: await handle.getFile() });
      } else if (handle.kind === "directory" && !name.startsWith(".")) {
        const sub = await readDirectoryHandleRecursive(handle, rel);
        for (const item of sub) entries.push(item);
      }
    }
    return entries;
  }

  async function autoFlushUnsavedEdits() {
    const buttons = Array.from(document.querySelectorAll("#root button"));
    const saveBtn = buttons.find(
      (b) => !b.disabled && /^save\b/i.test((b.textContent || "").trim()),
    );
    if (saveBtn) {
      saveBtn.click();
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  window.addEventListener("DOMContentLoaded", () => {
    const bar = document.createElement("div");
    bar.id = "ossclip-local-stream-bar";
    bar.innerHTML = `
      <div class="ossclip-bar-group">
        <span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:#22c55e;"></span>
        <span id="ossclip-stream-status" style="color:#a1a1aa;font-weight:500;">Disk Stream</span>
      </div>
      <div class="ossclip-bar-group" id="ossclip-bar-actions">
        <button id="ossclip-open-workdir" title="Open an ossclip workdir folder" style="cursor:pointer;background:#27272a;border:1px solid #3f3f46;color:#f4f4f5;padding:3px 9px;border-radius:5px;font-weight:500;font-size:11.5px;">Open Workdir</button>
        <input id="ossclip-workdir-fallback" type="file" webkitdirectory directory multiple style="display:none;" />
        <label title="Stream any local MP4/MOV/WebM straight from your SSD" style="cursor:pointer;background:#2563eb;border:1px solid #3b82f6;color:#fff;padding:3px 9px;border-radius:5px;font-weight:500;font-size:11.5px;">
          Open Local Video
          <input id="ossclip-open-video" type="file" accept="video/*" style="display:none;" />
        </label>
        <label title="Attach a render-props.json to the currently streaming video" style="cursor:pointer;background:#18181b;border:1px solid #3f3f46;color:#d4d4d8;padding:3px 8px;border-radius:5px;font-size:11.5px;">
          + Props JSON
          <input id="ossclip-open-props" type="file" accept=".json,application/json" style="display:none;" />
        </label>
        <button id="ossclip-dl-overrides" style="cursor:pointer;background:#059669;border:1px solid #10b981;color:#fff;padding:3px 9px;border-radius:5px;font-weight:500;font-size:11.5px;">Download overrides.json</button>
        <button id="ossclip-copy-edits" style="cursor:pointer;background:#18181b;border:1px solid #3f3f46;color:#d4d4d8;padding:3px 8px;border-radius:5px;font-size:11.5px;">Copy JSON</button>
      </div>
    `;
    const rootEl = document.getElementById("root");
    document.body.insertBefore(bar, rootEl);
    updateStatusBadge();

    function openJsonExportModal(payload, copiedOk) {
      const existing = document.getElementById("ossclip-json-modal");
      if (existing) existing.remove();
      const overlay = document.createElement("div");
      overlay.id = "ossclip-json-modal";
      overlay.style.cssText =
        "position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,0.72);display:flex;align-items:center;justify-content:center;padding:16px;font-family:system-ui,-apple-system,sans-serif;";
      overlay.innerHTML = `
        <div style="background:#15151b;border:1px solid #3f3f46;border-radius:10px;width:min(680px,95vw);max-height:85vh;display:flex;flex-direction:column;padding:14px;gap:10px;color:#f4f4f5;box-shadow:0 20px 50px rgba(0,0,0,0.6);">
          <div style="display:flex;align-items:center;justify-content:space-between;">
            <strong style="font-size:13px;">${copiedOk ? "Copied to clipboard" : "Press Ctrl+C / Cmd+C to copy your edits JSON"}</strong>
            <button id="ossclip-modal-close" style="cursor:pointer;background:#27272a;border:1px solid #3f3f46;color:#e4e4e7;padding:3px 9px;border-radius:5px;font-size:12px;">Close</button>
          </div>
          <textarea id="ossclip-modal-ta" readonly style="width:100%;height:340px;background:#0b0b0e;color:#a7f3d0;border:1px solid #27272a;border-radius:6px;padding:10px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;resize:vertical;box-sizing:border-box;"></textarea>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <span style="font-size:11px;color:#a1a1aa;">Local render: drop overrides.json in your workdir and run <code>ossclip</code></span>
            <div style="display:flex;gap:8px;">
              <button id="ossclip-modal-select" style="cursor:pointer;background:#2563eb;border:none;color:#fff;padding:5px 11px;border-radius:5px;font-size:12px;font-weight:600;">Select All</button>
              <button id="ossclip-modal-dl" style="cursor:pointer;background:#059669;border:none;color:#fff;padding:5px 11px;border-radius:5px;font-size:12px;font-weight:600;">Download overrides.json</button>
            </div>
          </div>
        </div>
      `;
      document.body.appendChild(overlay);
      const ta = document.getElementById("ossclip-modal-ta");
      ta.value = payload;
      ta.focus();
      ta.select();
      document.getElementById("ossclip-modal-close").onclick = () => overlay.remove();
      overlay.addEventListener("click", (ev) => {
        if (ev.target === overlay) overlay.remove();
      });
      document.getElementById("ossclip-modal-select").onclick = () => {
        ta.focus();
        ta.select();
        try {
          document.execCommand("copy");
        } catch {}
      };
      document.getElementById("ossclip-modal-dl").onclick = () =>
        window.__ossclipDownloadOverrides();
    }

    async function copyTextRobust(text) {
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch {}
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.cssText = "position:fixed;top:-9999px;left:-9999px;opacity:0;";
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        const ok = document.execCommand("copy");
        ta.remove();
        if (ok) return true;
      } catch {}
      return false;
    }

    window.__ossclipOpenExportModal = async () => {
      await autoFlushUnsavedEdits();
      const payload = JSON.stringify(
        { overrides: currentOverrides, feedback: currentFeedback },
        null,
        2,
      );
      openJsonExportModal(payload, false);
    };

    window.__ossclipDownloadOverrides = async () => {
      await autoFlushUnsavedEdits();
      const blob = new Blob([JSON.stringify(currentOverrides, null, 2)], {
        type: "application/json",
      });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "overrides.json";
      a.click();
    };

    document.getElementById("ossclip-open-workdir").addEventListener("click", async () => {
      if (typeof window.showDirectoryPicker === "function") {
        try {
          const dirHandle = await window.showDirectoryPicker({ mode: "readwrite" });
          const entries = await readDirectoryHandleRecursive(dirHandle);
          await loadLocalWorkdirFromEntries(dirHandle.name, entries, dirHandle);
          return;
        } catch (err) {
          if (err && err.name === "AbortError") return;
        }
      }
      document.getElementById("ossclip-workdir-fallback").click();
    });

    document.getElementById("ossclip-workdir-fallback").addEventListener("change", async (ev) => {
      const files = Array.from(ev.target.files || []);
      if (!files.length) return;
      const rootName = (files[0].webkitRelativePath || "workdir").split("/")[0];
      const entries = files.map((file) => {
        const parts = (file.webkitRelativePath || file.name).split("/");
        const relPath = parts.length > 1 ? parts.slice(1).join("/") : file.name;
        return { relPath, file };
      });
      await loadLocalWorkdirFromEntries(rootName, entries, null);
      ev.target.value = "";
    });

    document.getElementById("ossclip-open-video").addEventListener("change", async (ev) => {
      const file = ev.target.files && ev.target.files[0];
      if (!file) return;
      await loadSingleLocalVideo(file);
      ev.target.value = "";
    });

    document.getElementById("ossclip-open-props").addEventListener("change", async (ev) => {
      const file = ev.target.files && ev.target.files[0];
      if (!file) return;
      try {
        const raw = JSON.parse(await file.text());
        currentRenderProps = rewritePropsMediaUrls(raw, currentVideoUrl);
        triggerEditorReload();
      } catch (e) {
        alert("Invalid render-props.json: " + e.message);
      }
      ev.target.value = "";
    });

    document.getElementById("ossclip-dl-overrides").addEventListener("click", () => {
      void window.__ossclipDownloadOverrides();
    });

    document.getElementById("ossclip-copy-edits").addEventListener("click", async (e) => {
      await autoFlushUnsavedEdits();
      const payload = JSON.stringify(
        { overrides: currentOverrides, feedback: currentFeedback },
        null,
        2,
      );
      const btn = e.currentTarget;
      const prev = btn.textContent;
      const ok = await copyTextRobust(payload);
      if (ok) {
        btn.textContent = "Copied!";
        setTimeout(() => {
          btn.textContent = prev;
        }, 2000);
      } else {
        openJsonExportModal(payload, false);
      }
    });
  });
})();
