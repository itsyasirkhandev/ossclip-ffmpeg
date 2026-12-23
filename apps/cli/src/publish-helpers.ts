import { existsSync } from "node:fs";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { InvalidArgumentError } from "commander";
import { z } from "zod/v4";
import {
  PLATFORM_SIZE_CAP_BYTES,
  YOUTUBE_APPROVED_BASENAME,
  YoutubePackSchema,
  captionForProvider,
  deliveryEncodePlan,
  encodeEta,
  formatMinSec,
  type DeliveryPlan,
  type DurationViolation,
  type ClipykConfig,
  type PublishPost,
  type PublishProvider,
  type PublishReceipt,
  type PublishTarget,
  type PublishWhen,
  type YoutubePack,
} from "@clipyk/core";

/** The double-post guard's file — holds the last `PublishReceipt`. */
const PUBLISH_RECEIPT_BASENAME = "publish-receipt.json";

function publishReceiptPath(workdir: string): string {
  return join(workdir, PUBLISH_RECEIPT_BASENAME);
}

/**
 * `--at <iso>` → a validated FUTURE instant (§93a: reject, never coerce — a
 * typo'd date must not schedule a post for 1970 or fire immediately).
 */
export function atFlag(v: string, now: () => number = Date.now): string {
  const ms = Date.parse(v);
  if (Number.isNaN(ms)) {
    throw new InvalidArgumentError(
      `--at wants an ISO-8601 time like 2026-09-01T08:00:00+02:00, got "${v}"`,
    );
  }
  if (ms <= now()) {
    throw new InvalidArgumentError(`--at wants a time in the future, got "${v}" (already passed)`);
  }
  return new Date(ms).toISOString();
}

/** `--platforms a,b` → trimmed, lowercased, deduped identifiers. */
export function platformsFlag(v: string): string[] {
  const list = [
    ...new Set(
      v
        .split(",")
        .map((p) => p.trim().toLowerCase())
        .filter((p) => p.length > 0),
    ),
  ];
  if (list.length === 0) {
    throw new InvalidArgumentError(
      `--platforms wants a comma-separated list like "linkedin,instagram", got "${v}"`,
    );
  }
  return list;
}

/** `--accounts id1,id2` → trimmed ids (matched against integration ids). */
export function accountsFlag(v: string): string[] {
  const list = v
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  if (list.length === 0) {
    throw new InvalidArgumentError(
      `--accounts wants a comma-separated list of integration ids, got "${v}"`,
    );
  }
  return list;
}

export const POSTIZ_API_KEY_ENV = "CLIPYK_POSTIZ_API_KEY";

export function publishConfigured(
  config: Pick<ClipykConfig, "postizUrl">,
  env: NodeJS.ProcessEnv,
): { ok: true; baseUrl: string; apiKey: string } | { ok: false; message: string } {
  const url = typeof config.postizUrl === "string" ? config.postizUrl.trim() : "";
  const key = env[POSTIZ_API_KEY_ENV]?.trim() ?? "";
  const missing: string[] = [];
  if (url.length === 0)
    missing.push(`"postizUrl" in ~/.clipyk/config.json (your Postiz instance's URL)`);
  if (key.length === 0)
    missing.push(
      `${POSTIZ_API_KEY_ENV} in the environment or ~/.clipyk/.env (Postiz → Settings → Public API)`,
    );
  if (missing.length > 0) {
    return {
      ok: false,
      message: `publish needs a self-hosted Postiz instance (https://postiz.com). Missing: ${missing.join("; ")}.`,
    };
  }
  return { ok: true, baseUrl: url, apiKey: key };
}

function formatConnectedTargets(targets: PublishTarget[]): string {
  return (
    targets.map((t) => `  ${t.id}  ${t.provider}  ${t.name}`).join("\n") || "  (none connected)"
  );
}

function filterByPlatforms(targets: PublishTarget[], platforms: string[]): PublishTarget[] {
  const connectedProviders = new Set(targets.map((t) => t.provider));
  for (const p of platforms) {
    if (!connectedProviders.has(p)) {
      throw new Error(
        `no connected ${p} account in Postiz. Connected:\n${formatConnectedTargets(targets)}`,
      );
    }
  }
  const platformSet = new Set(platforms);
  return targets.filter((t) => platformSet.has(t.provider));
}

function pickByAccountIds(
  pool: PublishTarget[],
  allTargets: PublishTarget[],
  accountIds: string[],
): PublishTarget[] {
  const poolById = new Map(pool.map((t) => [t.id, t]));
  const picked: PublishTarget[] = [];
  for (const id of accountIds) {
    const hit = poolById.get(id);
    if (!hit)
      throw new Error(
        `no integration with id "${id}". Connected:\n${formatConnectedTargets(allTargets)}`,
      );
    picked.push(hit);
  }
  return picked;
}

export function selectTargets(
  targets: PublishTarget[],
  opts: { platforms?: string[]; accounts?: string[]; all?: boolean },
): PublishTarget[] {
  const pool = opts.platforms ? filterByPlatforms(targets, opts.platforms) : targets;
  if (opts.accounts) return pickByAccountIds(pool, targets, opts.accounts);
  if (opts.all && pool.length === 0) {
    throw new Error(
      `no connected accounts in Postiz. Connected:\n${formatConnectedTargets(targets)}`,
    );
  }
  return pool;
}

export function buildPublishPosts(
  pack: YoutubePack,
  targets: PublishTarget[],
  opts: { youtubePrivacy?: YoutubePrivacy } = {},
): PublishPost[] {
  return targets.map((target) => ({
    target,
    caption: captionForProvider(pack, target.provider),
    ...(target.provider === "youtube"
      ? {
          title: pack.titles[0],
          ...(opts.youtubePrivacy !== undefined ? { youtubePrivacy: opts.youtubePrivacy } : {}),
        }
      : {}),
  }));
}

/** `--youtube-privacy` — the values Postiz's own DTO accepts, nothing else. */
export const YOUTUBE_PRIVACIES = ["public", "unlisted", "private"] as const;
export type YoutubePrivacy = (typeof YOUTUBE_PRIVACIES)[number];

export function youtubePrivacyFlag(v: string): YoutubePrivacy {
  const found = YOUTUBE_PRIVACIES.find((p) => p === v.trim());
  if (found === undefined) {
    throw new InvalidArgumentError(
      `--youtube-privacy wants one of ${YOUTUBE_PRIVACIES.join(", ")}, got "${v}"`,
    );
  }
  return found;
}

/** `--delivery` — what actually uploads (2026-08-29 handoff, item 1). */
const DELIVERY_MODES = ["auto", "master"] as const;
export type DeliveryMode = (typeof DELIVERY_MODES)[number];

export function deliveryFlag(v: string): DeliveryMode {
  const parsed = z.enum(DELIVERY_MODES).safeParse(v.trim());
  if (!parsed.success) {
    throw new InvalidArgumentError(
      `--delivery wants one of ${DELIVERY_MODES.join(", ")}, got "${v}"`,
    );
  }
  return parsed.data;
}

export function encodeProgressLine(
  durationSec: number,
  p: { outTimeSec?: number; speed?: number },
): string {
  const pct =
    durationSec > 0 && p.outTimeSec !== undefined
      ? Math.min(100, Math.floor((p.outTimeSec / durationSec) * 100))
      : 0;
  const eta =
    p.outTimeSec !== undefined && p.speed !== undefined
      ? encodeEta(durationSec, p.outTimeSec, p.speed)
      : null;
  const tail = eta !== null ? ` · ~${formatMinSec(eta)} left (${p.speed!.toFixed(1)}x)` : "";
  return `▸ encoding delivery … ${pct}%${tail}`;
}

export function durationCapMessages(
  violations: DurationViolation[],
  durationSec: number,
): string[] {
  return violations.map(
    (v) =>
      `▸ ${v.target.provider} capped at ${formatMinSec(v.capSec)}, video is ` +
      `${formatMinSec(durationSec)} — skipping ${v.target.name}`,
  );
}

function sizeCapGroups(targets: PublishTarget[]): Map<number, PublishTarget[]> {
  const groups = new Map<number, PublishTarget[]>();
  for (const t of targets) {
    const capBytes = PLATFORM_SIZE_CAP_BYTES[t.provider];
    if (capBytes === undefined) continue;
    const group = groups.get(capBytes);
    if (group !== undefined) group.push(t);
    else groups.set(capBytes, [t]);
  }
  return groups;
}

export function sizeCapUnattainableMessages(
  group: PublishTarget[],
  capBytes: number,
  fittedKbps: number,
  durationSec: number,
): string[] {
  const capMb = Math.round(capBytes / 1_000_000);
  return group.map(
    (t) =>
      `▸ ${t.provider} needs ≤${capMb}MB but a ${formatMinSec(durationSec)} video fits only ` +
      `~${fittedKbps} kbps — skipping ${t.name}; publish it manually or shorten the cut`,
  );
}

export function masterOverCapWarning(
  group: PublishTarget[],
  capBytes: number,
  masterBytes: number,
): string {
  const providers = [...new Set(group.map((t) => t.provider))].join(", ");
  return (
    `▸ WARNING: the master is ${Math.round(masterBytes / 1_000_000)}MB, over the ` +
    `${Math.round(capBytes / 1_000_000)}MB ${providers} cap — uploading it anyway (--delivery master)`
  );
}

export function attachDeliveryMedia(
  posts: PublishPost[],
  defaultPath: string,
  cappedPaths: ReadonlyMap<number, string>,
): PublishPost[] {
  return posts.map((p) => {
    const capBytes = PLATFORM_SIZE_CAP_BYTES[p.target.provider];
    const path = capBytes !== undefined ? cappedPaths.get(capBytes) : undefined;
    return path !== undefined && path !== defaultPath ? { ...p, videoPath: path } : p;
  });
}

export function describeUpload(mode: DeliveryMode, plan: DeliveryPlan | null): string {
  if (mode === "master") return "master (--delivery master)";
  return plan === null
    ? "master (already within delivery limits)"
    : `${plan.fileName} (delivery encode, cached in workdir)`;
}

async function listPublishPackCandidates(workdir: string): Promise<string[] | null> {
  const approved = join(workdir, YOUTUBE_APPROVED_BASENAME);
  try {
    const cachePaths = (await readdir(workdir))
      .filter((name) => /^youtube-.+\.json$/.test(name) && name !== YOUTUBE_APPROVED_BASENAME)
      .map((name) => join(workdir, name));
    const caches = await Promise.all(
      cachePaths.map(async (path) => ({ path, mtime: (await stat(path)).mtimeMs })),
    );
    caches.sort((a, b) => b.mtime - a.mtime);
    return [approved, ...caches.map((c) => c.path)];
  } catch {
    return null;
  }
}

async function tryReadYoutubePack(path: string): Promise<YoutubePack | null> {
  if (!existsSync(path)) return null;
  try {
    const raw = JSON.parse(await readFile(path, "utf8")) as unknown;
    const inner =
      typeof raw === "object" && raw !== null && "pack" in (raw as Record<string, unknown>)
        ? (raw as { pack: unknown }).pack
        : raw;
    const parsed = YoutubePackSchema.safeParse(inner);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function loadPublishPack(workdir: string): Promise<YoutubePack | null> {
  const candidates = await listPublishPackCandidates(workdir);
  if (!candidates) return null;
  for (const path of candidates) {
    const pack = await tryReadYoutubePack(path);
    if (pack) return pack;
  }
  return null;
}

export async function readPublishReceipt(workdir: string): Promise<PublishReceipt | null> {
  const path = publishReceiptPath(workdir);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(await readFile(path, "utf8")) as PublishReceipt;
  } catch {
    return null;
  }
}

/** One line per outgoing post, for the confirm prompt and --dry-run. */
export function summarizePosts(posts: PublishPost[], when: PublishWhen): string {
  const head = when.kind === "now" ? "publish NOW" : `schedule for ${when.iso}`;
  const rows = posts.map((p) => {
    const firstLine = p.caption.split("\n")[0] ?? "";
    const preview = firstLine.length > 60 ? `${firstLine.slice(0, 57)}...` : firstLine;
    return `  ${p.target.provider.padEnd(10)} ${p.target.name.padEnd(20)} ${p.caption.length} chars  "${preview}"`;
  });
  return [`▸ ${head} → ${posts.length} account(s):`, ...rows].join("\n");
}

export interface DeliverySourceInfo {
  width: number;
  height: number;
  fps: number;
  duration: number;
  sizeBytes: number;
}

export async function buildDeliverySource(
  out: string,
  masterProbe: { width: number; height: number; fps: number; duration: number },
): Promise<DeliverySourceInfo> {
  const sizeBytes = (await stat(out)).size;
  return {
    width: masterProbe.width,
    height: masterProbe.height,
    fps: masterProbe.fps,
    duration: masterProbe.duration,
    sizeBytes,
  };
}

export interface UnattainableCapGroup {
  capBytes: number;
  group: PublishTarget[];
  fittedKbps: number;
}

export interface SizeCapFilterResult {
  picked: PublishTarget[];
  capGroups: Map<number, PublishTarget[]>;
  cappedPlans: Map<number, DeliveryPlan | null>;
  unattainable: UnattainableCapGroup[];
}

export function filterSizeCapTargets(
  initialPicked: PublishTarget[],
  src: DeliverySourceInfo,
  deliveryMode: DeliveryMode,
): SizeCapFilterResult {
  let picked = initialPicked;
  let capGroups = sizeCapGroups(picked);
  const cappedPlans = new Map<number, DeliveryPlan | null>();
  const unattainable: UnattainableCapGroup[] = [];
  if (deliveryMode === "master") {
    return { picked, capGroups, cappedPlans, unattainable };
  }
  for (const [capBytes, group] of capGroups) {
    const capped = deliveryEncodePlan(src, { sizeCapBytes: capBytes });
    if (capped !== null && "unattainable" in capped) {
      unattainable.push({ capBytes, group, fittedKbps: capped.fittedKbps });
      const over = new Set(group.map((t) => t.id));
      picked = picked.filter((t) => !over.has(t.id));
    } else {
      cappedPlans.set(capBytes, capped);
    }
  }
  capGroups = sizeCapGroups(picked);
  return { picked, capGroups, cappedPlans, unattainable };
}

export async function publishAndWriteReceipt(
  provider: PublishProvider,
  workdir: string,
  args: {
    videoPath: string;
    posts: PublishPost[];
    cappedPaths: ReadonlyMap<number, string>;
    when: PublishWhen;
  },
): Promise<PublishReceipt> {
  const result = await provider.publish({
    videoPath: args.videoPath,
    posts: attachDeliveryMedia(args.posts, args.videoPath, args.cappedPaths),
    when: args.when,
  });
  await writeFile(publishReceiptPath(workdir), `${JSON.stringify(result, null, 2)}\n`);
  return result;
}

export async function encodeCappedVariants(
  capGroups: ReadonlyMap<number, PublishTarget[]>,
  runEnsure: (sizeCapBytes: number) => Promise<{ path: string }>,
): Promise<Map<number, string>> {
  const cappedPaths = new Map<number, string>();
  const caps = [...capGroups.keys()];
  const encodeAt = async (index: number): Promise<void> => {
    if (index >= caps.length) return;
    const capBytes = caps[index]!;
    cappedPaths.set(capBytes, (await runEnsure(capBytes)).path);
    await encodeAt(index + 1);
  };
  await encodeAt(0);
  return cappedPaths;
}
