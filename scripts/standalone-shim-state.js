(function () {
  const cfg = window.__OSSCLIP_STANDALONE__ || {};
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

  const OBJECT_OVERRIDE_KEYS = [
    "theme",
    "scenes",
    "captions",
    "captionWordsHidden",
    "captionLineTiming",
    "captionLineWindows",
    "cleanup",
  ];
  const ARRAY_OVERRIDE_KEYS = ["captionRangeEdits", "splits", "cuts", "redactions"];
  const COUNT_OBJECT_KEYS = ["scenes", "captions", "captionWordsHidden", "theme"];
  const COUNT_ARRAY_KEYS = ["captionRangeEdits", "splits", "cuts", "redactions"];

  function normalizeOverrides(raw) {
    const base = JSON.parse(JSON.stringify(EMPTY_OVERRIDES));
    if (!raw || typeof raw !== "object") return base;
    const out = Object.assign(base, raw);
    for (const key of OBJECT_OVERRIDE_KEYS) {
      out[key] = Object.assign({}, base[key], raw[key] || {});
    }
    for (const key of ARRAY_OVERRIDE_KEYS) {
      out[key] = Array.isArray(raw[key]) ? raw[key] : [];
    }
    return out;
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
    const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    const val = bytes / Math.pow(1024, exp);
    return `${val.toFixed(exp >= 2 ? 2 : 0)} ${units[exp]}`;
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
        const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 10;
        resolve({ duration: dur, width: v.videoWidth || 1920, height: v.videoHeight || 1080 });
        v.src = "";
      };
      v.onerror = () =>
        reject(new Error("Browser could not decode video metadata (ensure H.264/MP4 or WebM)."));
      v.src = blobUrl;
    });
  }

  function createInitialState() {
    const videoBlob = cfg.videoBase64 ? b64ToBlob(cfg.videoBase64, "video/mp4") : null;
    const videoUrl = videoBlob ? URL.createObjectURL(videoBlob) : "";
    const emptyProps = {
      videoFileName: "",
      spans: [],
      captionLines: [],
      sceneCues: [],
      baseSceneCues: [],
      theme: DEFAULT_THEME,
      settings: { width: 1920, height: 1080, fps: 30 },
      outputDurationSec: 10,
      zoomPlan: [],
      sourceTextRegions: [],
    };
    const renderProps = cfg.renderProps
      ? Object.assign({}, cfg.renderProps, videoUrl ? { videoFileName: videoUrl } : {})
      : emptyProps;
    return {
      defaultTheme: DEFAULT_THEME,
      customMediaAssets: new Map(),
      overlayLibrary: [],
      sfxLibrary: [],
      localFiles: new Map(),
      localBlobUrls: new Map(),
      activeDirHandle: null,
      currentWorkdirName: cfg.workdirName || "standalone",
      currentSourceLabel: cfg.sourceLabel || "No video loaded",
      currentVideoBlob: videoBlob,
      currentVideoUrl: videoUrl,
      currentRenderProps: renderProps,
      currentTranscript: cfg.transcript || null,
      currentOverrides: normalizeOverrides(cfg.overrides || null),
      currentFeedback: [],
      currentCleanup: [],
    };
  }

  const state = createInitialState();

  function revokeOldBlobUrls() {
    for (const url of state.localBlobUrls.values()) {
      try {
        URL.revokeObjectURL(url);
      } catch {}
    }
    state.localBlobUrls.clear();
  }

  function getLocalFile(relPath) {
    const clean = String(relPath || "").replace(/^\/+/, "");
    return state.localFiles.get(clean) || state.localFiles.get(clean.toLowerCase()) || null;
  }

  function getLocalBlobUrl(relPath) {
    const clean = String(relPath || "").replace(/^\/+/, "");
    if (state.localBlobUrls.has(clean)) return state.localBlobUrls.get(clean);
    const file = getLocalFile(clean);
    if (!file) return null;
    const url = URL.createObjectURL(file);
    state.localBlobUrls.set(clean, url);
    return url;
  }

  function buildIconifyCdnUrl(id, color) {
    const parts = String(id || "").split(":");
    if (parts.length < 2 || !parts[0] || !parts[1]) return "";
    const qs = color ? `?color=${encodeURIComponent(color)}` : "";
    return `https://api.iconify.design/${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}.svg${qs}`;
  }

  function resolveIconifyAsset(norm, fallback) {
    try {
      const u = new URL(norm, "http://local");
      return buildIconifyCdnUrl(u.searchParams.get("id"), u.searchParams.get("color"));
    } catch {
      return fallback;
    }
  }

  function resolveLibraryAsset(norm, fallback) {
    try {
      const id = new URL(norm, "http://local").searchParams.get("id");
      const entry = state.overlayLibrary.find((x) => x.id === id);
      if (!entry) return fallback;
      if (entry.previewUrl) return entry.previewUrl;
      return state.customMediaAssets.get(entry.file) || fallback;
    } catch {
      return fallback;
    }
  }

  function resolveSfxAsset(norm, fallback) {
    try {
      const id = new URL(norm, "http://local").searchParams.get("id");
      const snd = state.sfxLibrary.find((s) => s.id === id);
      return (snd && state.customMediaAssets.get(snd.file)) || fallback;
    } catch {
      return fallback;
    }
  }

  function resolveMediaAsset(norm, fallback) {
    const rel = norm.slice("/media/".length);
    return state.customMediaAssets.get(rel) || getLocalBlobUrl(rel) || fallback;
  }

  const ASSET_RESOLVERS = [
    ["/api/iconify/svg", resolveIconifyAsset],
    ["/api/library/file", resolveLibraryAsset],
    ["/api/sfx/audio", resolveSfxAsset],
    ["/media/", resolveMediaAsset],
  ];

  window.__ossclipResolveAsset = function (path) {
    if (!path || /^(?:https?|blob|data):/.test(path)) return path;
    const norm = path.startsWith("/") ? path : "/" + path;
    if (WALLPAPER_ASSETS[norm]) return WALLPAPER_ASSETS[norm];
    for (const [prefix, fn] of ASSET_RESOLVERS) {
      if (norm.startsWith(prefix)) return fn(norm, path);
    }
    return path;
  };

  function rewriteVideoField(val, fallback) {
    if (!val) return fallback;
    if (/^(?:https?|blob|data):/.test(val)) return val;
    return getLocalBlobUrl(val) || fallback;
  }

  function rewritePropsMediaUrls(props, fallbackVideoUrl) {
    const out = JSON.parse(JSON.stringify(props));
    out.videoFileName = rewriteVideoField(out.videoFileName, fallbackVideoUrl);
    if (out.coverInVideo && out.coverInVideo.fileName) {
      out.coverInVideo.fileName = rewriteVideoField(
        out.coverInVideo.fileName,
        out.coverInVideo.fileName,
      );
    }
    return out;
  }

  function countEdits(doc) {
    let n = 0;
    for (const k of COUNT_OBJECT_KEYS) n += Object.keys(doc[k] || {}).length;
    for (const k of COUNT_ARRAY_KEYS) n += (doc[k] || []).length;
    if (doc.frameStyle) n += 1;
    if (doc.colorGrade !== undefined) n += 1;
    const ov = doc.overlays;
    if (ov && (Object.keys(ov.edits || {}).length || (ov.added || []).length)) n += 1;
    return n;
  }

  function updateStatusBadge(flashText) {
    const el = document.getElementById("ossclip-stream-status");
    if (!el) return;
    if (flashText) {
      el.textContent = flashText;
      return;
    }
    const rw = state.activeDirHandle ? "Disk R/W" : "Disk Stream";
    el.textContent = `${rw} • ${state.currentSourceLabel} • ${countEdits(state.currentOverrides)} edit(s)`;
  }

  function triggerEditorReload() {
    updateStatusBadge();
    window.dispatchEvent(new Event("ossclip:reload-production"));
  }

  async function writeDiskFile(filename, jsonObj) {
    if (!state.activeDirHandle) return false;
    try {
      const fh = await state.activeDirHandle.getFileHandle(filename, { create: true });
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
    return (input && typeof input.url === "string" && input.url) || "";
  }

  window.__ossclipShim = {
    state,
    normalizeOverrides,
    formatBytes,
    formatDur,
    probeVideoMetadata,
    revokeOldBlobUrls,
    getLocalFile,
    getLocalBlobUrl,
    buildIconifyCdnUrl,
    rewritePropsMediaUrls,
    updateStatusBadge,
    triggerEditorReload,
    writeDiskFile,
    jsonRes,
    emptyChunkSnapshot,
    parseBody,
    resolveInputUrl,
  };
})();
