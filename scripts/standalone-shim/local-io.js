(function () {
  const shim = window.__ossclipShim;
  const { state } = shim;

  async function loadSingleLocalVideo(file) {
    shim.updateStatusBadge(`Probing ${file.name} (${shim.formatBytes(file.size)})...`);
    const blobUrl = URL.createObjectURL(file);
    try {
      const meta = await shim.probeVideoMetadata(blobUrl);
      shim.revokeOldBlobUrls();
      state.localFiles.clear();
      state.activeDirHandle = null;
      state.localFiles.set(file.name, file);
      state.localFiles.set(file.name.toLowerCase(), file);
      state.localBlobUrls.set(file.name, blobUrl);
      state.currentVideoBlob = file;
      state.currentVideoUrl = blobUrl;
      state.currentWorkdirName = `local-video: ${file.name}`;
      state.currentSourceLabel = `${file.name} (${shim.formatDur(meta.duration)} • ${meta.width}×${meta.height} • ${shim.formatBytes(file.size)})`;
      state.currentRenderProps = {
        videoFileName: blobUrl,
        spans: [{ srcIn: 0, srcOut: meta.duration, outIn: 0, outOut: meta.duration }],
        captionLines: [],
        sceneCues: [],
        baseSceneCues: [],
        theme: state.defaultTheme,
        settings: { width: meta.width, height: meta.height, fps: 30 },
        outputDurationSec: meta.duration,
        zoomPlan: [],
        sourceTextRegions: [],
      };
      state.currentTranscript = null;
      state.currentOverrides = shim.normalizeOverrides(null);
      state.currentFeedback = [];
      state.currentCleanup = [];
      shim.triggerEditorReload();
    } catch (err) {
      URL.revokeObjectURL(blobUrl);
      shim.updateStatusBadge();
      alert(err.message || String(err));
    }
  }

  function indexWorkdirEntries(fileEntries) {
    let firstVideoFile = null;
    for (const { relPath, file } of fileEntries) {
      const clean = relPath.replace(/^\/+/, "");
      state.localFiles.set(clean, file);
      state.localFiles.set(clean.toLowerCase(), file);
      if (!firstVideoFile && /\.(mp4|mov|webm|m4v)$/i.test(clean)) {
        firstVideoFile = { relPath: clean, file };
      }
    }
    return firstVideoFile;
  }

  async function resolveWorkdirTranscript(renderProps) {
    const trFile = shim.getLocalFile("transcript.json");
    if (trFile) return JSON.parse(await trFile.text());
    if (!Array.isArray(renderProps.captionLines)) return null;
    const words = [];
    for (const line of renderProps.captionLines) {
      for (const wd of line.words || []) words.push({ text: wd.text, start: wd.start, end: wd.end });
    }
    return words.length ? { language: "en", words } : null;
  }

  async function loadWorkdirFeedback() {
    const fbFile = shim.getLocalFile("feedback.json");
    if (!fbFile) return [];
    try {
      const parsed = JSON.parse(await fbFile.text());
      return Array.isArray(parsed) ? parsed : parsed.comments || [];
    } catch {
      return [];
    }
  }

  function buildWorkdirLabel(dirName, props, fileSize) {
    const dur = props.outputDurationSec || (props.spans && props.spans[0] ? props.spans[0].outOut : 0);
    const w = (props.settings && props.settings.width) || "?";
    const h = (props.settings && props.settings.height) || "?";
    return `${dirName} (${shim.formatDur(dur)} • ${w}×${h} • ${shim.formatBytes(fileSize)})`;
  }

  async function loadLocalWorkdirFromEntries(dirName, fileEntries, dirHandle) {
    shim.updateStatusBadge(`Indexing ${dirName}...`);
    shim.revokeOldBlobUrls();
    state.localFiles.clear();
    state.activeDirHandle = dirHandle || null;

    const firstVideoFile = indexWorkdirEntries(fileEntries);
    const propsFile = shim.getLocalFile("render-props.json");
    if (!propsFile) {
      if (firstVideoFile) return loadSingleLocalVideo(firstVideoFile.file);
      shim.updateStatusBadge();
      alert("No render-props.json or video file found in that folder.");
      return;
    }

    const rawProps = JSON.parse(await propsFile.text());
    const videoRel = rawProps.videoFileName || (firstVideoFile && firstVideoFile.relPath) || "mezzanine.mp4";
    const videoFile = shim.getLocalFile(videoRel) || (firstVideoFile && firstVideoFile.file) || null;
    if (!videoFile) {
      shim.updateStatusBadge();
      alert(`Found render-props.json, but video file "${videoRel}" is missing in this folder.`);
      return;
    }

    const videoBlobUrl = URL.createObjectURL(videoFile);
    state.localBlobUrls.set(videoRel, videoBlobUrl);
    state.currentVideoBlob = videoFile;
    state.currentVideoUrl = videoBlobUrl;
    state.currentRenderProps = shim.rewritePropsMediaUrls(rawProps, videoBlobUrl);
    state.currentWorkdirName = dirName;
    state.currentSourceLabel = buildWorkdirLabel(dirName, state.currentRenderProps, videoFile.size);

    const ovFile = shim.getLocalFile("overrides.json");
    state.currentOverrides = shim.normalizeOverrides(ovFile ? JSON.parse(await ovFile.text()) : null);
    state.currentTranscript = await resolveWorkdirTranscript(state.currentRenderProps);
    state.currentFeedback = await loadWorkdirFeedback();
    shim.triggerEditorReload();
  }

  async function readDirectoryHandleRecursive(dirHandle, prefix = "") {
    const entries = [];
    for await (const [name, handle] of dirHandle.entries()) {
      const rel = prefix ? `${prefix}/${name}` : name;
      if (handle.kind === "file") {
        entries.push({ relPath: rel, file: await handle.getFile() });
      } else if (handle.kind === "directory" && !name.startsWith(".")) {
        entries.push(...(await readDirectoryHandleRecursive(handle, rel)));
      }
    }
    return entries;
  }

  async function autoFlushUnsavedEdits() {
    const buttons = Array.from(document.querySelectorAll("#root button"));
    const saveBtn = buttons.find((b) => !b.disabled && /^save\b/i.test((b.textContent || "").trim()));
    if (saveBtn) {
      saveBtn.click();
      await new Promise((r) => setTimeout(r, 150));
    }
  }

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
    document.getElementById("ossclip-modal-dl").onclick = () => window.__ossclipDownloadOverrides();
  }

  async function tryClipboardApi(text) {
    if (!navigator.clipboard || typeof navigator.clipboard.writeText !== "function") return false;
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }

  function tryExecCommandCopy(text) {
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
      return Boolean(ok);
    } catch {
      return false;
    }
  }

  async function copyTextRobust(text) {
    return (await tryClipboardApi(text)) || tryExecCommandCopy(text);
  }

  async function handleOpenWorkdirClick() {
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
  }

  function buildTopBarElement() {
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
    return bar;
  }

  function bindTopBarHandlers() {
    document.getElementById("ossclip-open-workdir").addEventListener("click", handleOpenWorkdirClick);

    document.getElementById("ossclip-workdir-fallback").addEventListener("change", async (ev) => {
      const files = Array.from(ev.target.files || []);
      if (!files.length) return;
      const rootName = (files[0].webkitRelativePath || "workdir").split("/")[0];
      const entries = files.map((file) => {
        const parts = (file.webkitRelativePath || file.name).split("/");
        return { relPath: parts.length > 1 ? parts.slice(1).join("/") : file.name, file };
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
        state.currentRenderProps = shim.rewritePropsMediaUrls(JSON.parse(await file.text()), state.currentVideoUrl);
        shim.triggerEditorReload();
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
      const payload = JSON.stringify({ overrides: state.currentOverrides, feedback: state.currentFeedback }, null, 2);
      const btn = e.currentTarget;
      const prev = btn.textContent;
      if (await copyTextRobust(payload)) {
        btn.textContent = "Copied!";
        setTimeout(() => {
          btn.textContent = prev;
        }, 2000);
      } else {
        openJsonExportModal(payload, false);
      }
    });
  }

  window.__ossclipOpenExportModal = async () => {
    await autoFlushUnsavedEdits();
    const payload = JSON.stringify({ overrides: state.currentOverrides, feedback: state.currentFeedback }, null, 2);
    openJsonExportModal(payload, false);
  };

  window.__ossclipDownloadOverrides = async () => {
    await autoFlushUnsavedEdits();
    const blob = new Blob([JSON.stringify(state.currentOverrides, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "overrides.json";
    a.click();
  };

  window.addEventListener("DOMContentLoaded", () => {
    document.body.insertBefore(buildTopBarElement(), document.getElementById("root"));
    shim.updateStatusBadge();
    bindTopBarHandlers();
  });
})();
