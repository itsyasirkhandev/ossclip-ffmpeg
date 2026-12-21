import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export interface AnnotatedTileStamp {
  id: string;
  sec: number;
  status?: "ok" | "warn" | "error";
}

export interface QaDashboardFindingLike {
  pillar: string;
  severity: "info" | "warning" | "error";
  code: string;
  message: string;
  atSec?: number;
}

export interface QaDashboardInput {
  videoPath: string;
  durationSec: number;
  score: number;
  grade: string;
  audio: { integratedLufs: number | null; truePeakDbtp: number | null; hasAudio: boolean };
  sceneCount: number;
  screenCueCount: number;
  lumaWaveform: readonly number[];
  findings: readonly QaDashboardFindingLike[];
  contactSheetPath?: string;
}

function escapeDrawtext(text: string): string {
  return text.replace(/[\\':]/g, (ch) => `\\${ch}`);
}

function statusBadgeColor(status: AnnotatedTileStamp["status"]): string {
  if (status === "error") return "0xdc2626";
  if (status === "warn") return "0xd97706";
  return "0x16a34a";
}

/**
 * Render an annotated PNG telemetry contact sheet with burned-in scene ID,
 * timestamp header bar, and color-coded status strip per tile.
 */
export function buildAnnotatedContactSheet(
  videoPath: string,
  stamps: readonly AnnotatedTileStamp[],
  outPath: string,
): boolean {
  if (stamps.length === 0) return false;
  mkdirSync(dirname(outPath), { recursive: true });
  const dir = mkdtempSync(join(tmpdir(), "clipyk-qa-sheet-"));
  try {
    let idx = 0;
    for (const s of stamps) {
      const frameFile = join(dir, `f_${String(idx).padStart(3, "0")}.png`);
      const label = escapeDrawtext(`${s.id} @ ${s.sec.toFixed(1)}s`);
      const barColor = statusBadgeColor(s.status);
      const vf = [
        "scale=360:-2",
        "drawbox=x=0:y=0:w=iw:h=34:color=0x0b0b0e@0.82:t=fill",
        `drawbox=x=0:y=32:w=iw:h=4:color=${barColor}:t=fill`,
        `drawtext=text='${label}':fontcolor=white:fontsize=15:x=10:y=10`,
      ].join(",");
      const r = spawnSync("ffmpeg", [
        "-y",
        "-v",
        "error",
        "-ss",
        s.sec.toFixed(2),
        "-i",
        videoPath,
        "-frames:v",
        "1",
        "-vf",
        vf,
        frameFile,
      ]);
      if (r.status === 0 && existsSync(frameFile)) idx++;
    }
    if (idx === 0) return false;
    const cols = Math.min(4, idx);
    const rows = Math.ceil(idx / cols);
    const tile = spawnSync("ffmpeg", [
      "-y",
      "-v",
      "error",
      "-i",
      join(dir, "f_%03d.png"),
      "-vf",
      `tile=${cols}x${rows}:padding=8:margin=8:color=0x111114`,
      outPath,
    ]);
    return tile.status === 0 && existsSync(outPath);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function escapeHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderWaveformSvg(values: readonly number[]): string {
  if (values.length === 0) return "";
  const w = 640;
  const h = 80;
  const step = w / Math.max(1, values.length - 1);
  const pts = values
    .map(
      (v, i) =>
        `${(i * step).toFixed(1)},${(h - (Math.min(255, Math.max(0, v)) / 255) * h).toFixed(1)}`,
    )
    .join(" ");
  return `<svg viewBox="0 0 ${w} ${h}" class="wave"><polyline fill="none" stroke="#38bdf8" stroke-width="2.5" points="${pts}" /></svg>`;
}

function renderFindingsRows(findings: readonly QaDashboardFindingLike[]): string {
  if (findings.length === 0) {
    return `<tr><td colspan="4" class="ok">All QA checks passed with zero findings.</td></tr>`;
  }
  return findings
    .map((f) => {
      const at = f.atSec !== undefined ? `${f.atSec.toFixed(2)}s` : "—";
      return `<tr><td><span class="sev sev-${escapeHtml(f.severity)}">${escapeHtml(f.severity)}</span></td><td>${escapeHtml(f.pillar)}</td><td>${at}</td><td>${escapeHtml(f.message)}</td></tr>`;
    })
    .join("\n");
}

function embedSheetDataUri(sheetPath?: string): string {
  if (!sheetPath || !existsSync(sheetPath)) return "";
  const b64 = readFileSync(sheetPath).toString("base64");
  return `<section class="card"><h2>Annotated Telemetry Sheet</h2><img class="sheet" src="data:image/png;base64,${b64}" alt="QA contact sheet" /></section>`;
}

/** Generate a self-contained HTML QA telemetry dashboard string. */
export function renderQaDashboardHtml(input: QaDashboardInput): string {
  const lufs =
    input.audio.integratedLufs !== null ? `${input.audio.integratedLufs.toFixed(1)} LUFS` : "n/a";
  const peak =
    input.audio.truePeakDbtp !== null ? `${input.audio.truePeakDbtp.toFixed(1)} dBFS` : "n/a";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>clipyk QA Telemetry Dashboard</title>
<style>
  body{margin:0;background:#0b0b0e;color:#f4f4f5;font:14px/1.5 ui-sans-serif,system-ui,sans-serif;padding:24px}
  .wrap{max-width:1080px;margin:0 auto;display:grid;gap:16px}
  .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px}
  .card{background:#14141a;border:1px solid #27272a;border-radius:12px;padding:16px}
  .kpi{font-size:28px;font-weight:700;margin-top:4px}
  .label{color:#a1a1aa;font-size:12px;text-transform:uppercase;letter-spacing:.06em}
  table{width:100%;border-collapse:collapse}
  th,td{text-align:left;padding:8px 10px;border-bottom:1px solid #27272a}
  .sev{padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;text-transform:uppercase}
  .sev-error{background:#7f1d1d;color:#fecaca}.sev-warning{background:#78350f;color:#fde68a}.sev-info{background:#1e3a8a;color:#bfdbfe}
  .ok{color:#4ade80}.wave{width:100%;height:80px;display:block}.sheet{width:100%;border-radius:8px;margin-top:8px}
</style>
</head>
<body>
<div class="wrap">
  <div class="card">
    <div class="label">clipyk QA Telemetry</div>
    <h1 style="margin:4px 0 0">${escapeHtml(input.videoPath)}</h1>
  </div>
  <div class="grid">
    <div class="card"><div class="label">Score / Grade</div><div class="kpi">${input.score}/100 (${escapeHtml(input.grade)})</div></div>
    <div class="card"><div class="label">Duration</div><div class="kpi">${input.durationSec.toFixed(1)}s</div></div>
    <div class="card"><div class="label">Audio Loudness</div><div class="kpi">${lufs}</div><div class="label">Peak ${peak}</div></div>
    <div class="card"><div class="label">Timeline Items</div><div class="kpi">${input.sceneCount} cards · ${input.screenCueCount} cues</div></div>
  </div>
  <section class="card"><h2>BT.709 Luminance Waveform</h2>${renderWaveformSvg(input.lumaWaveform)}</section>
  <section class="card"><h2>Findings (${input.findings.length})</h2>
    <table><thead><tr><th>Severity</th><th>Pillar</th><th>Time</th><th>Detail</th></tr></thead>
    <tbody>${renderFindingsRows(input.findings)}</tbody></table>
  </section>
  ${embedSheetDataUri(input.contactSheetPath)}
</div>
</body>
</html>`;
}

export function writeQaDashboardHtml(input: QaDashboardInput, outPath: string): void {
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, renderQaDashboardHtml(input), "utf8");
}
