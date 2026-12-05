import { existsSync } from "node:fs";
import {
  buildPostsPayload,
  checkDurationCaps,
  createPostizProvider,
  deliveryEncodePlan,
  ensureDeliveryFile,
  formatMinSec,
  loadConfig,
  probe,
  type DeliveryPlan,
  type OssclipConfig,
  type PublishPost,
  type PublishProvider,
  type PublishTarget,
  type PublishWhen,
  type YoutubePack,
} from "@ossclip/core";
import { readRecordedCommand, recordedOutPath } from "./cover";
import {
  buildDeliverySource,
  buildPublishPosts,
  describeUpload,
  durationCapMessages,
  encodeCappedVariants,
  encodeProgressLine,
  filterSizeCapTargets,
  loadPublishPack,
  masterOverCapWarning,
  publishAndWriteReceipt,
  publishConfigured,
  readPublishReceipt,
  selectTargets,
  sizeCapUnattainableMessages,
  summarizePosts,
  type DeliveryMode,
  type YoutubePrivacy,
} from "./publish-helpers";

export { formatMinSec } from "@ossclip/core";
export {
  POSTIZ_API_KEY_ENV,
  PUBLISH_RECEIPT_BASENAME,
  YOUTUBE_PRIVACIES,
  accountsFlag,
  atFlag,
  attachDeliveryMedia,
  buildPublishPosts,
  deliveryFlag,
  describeUpload,
  durationCapMessages,
  encodeProgressLine,
  loadPublishPack,
  masterOverCapWarning,
  platformsFlag,
  publishConfigured,
  readPublishReceipt,
  selectTargets,
  sizeCapGroups,
  sizeCapUnattainableMessages,
  summarizePosts,
  youtubePrivacyFlag,
  type DeliveryMode,
  type YoutubePrivacy,
} from "./publish-helpers";

/**
 * `ossclip publish` — push the finished render to the user's own social
 * accounts through their self-hosted Postiz instance.
 */

export interface PublishFlags {
  at?: string;
  platforms?: string[];
  accounts?: string[];
  all?: boolean;
  dryRun?: boolean;
  yes?: boolean;
  force?: boolean;
  /** `--youtube-privacy`; undefined = the payload's safe `private` default. */
  youtubePrivacy?: YoutubePrivacy;
  /** `--delivery`; undefined = `auto` (upload the delivery encode). */
  delivery?: DeliveryMode;
}

export interface PublishDeps {
  provider?: PublishProvider;
  config?: OssclipConfig;
  env?: NodeJS.ProcessEnv;
  probeVideo?: typeof probe;
  ensureDelivery?: typeof ensureDeliveryFile;
}

async function loadPublishArtifacts(
  workdir: string,
  force?: boolean,
): Promise<{ out: string; pack: YoutubePack }> {
  const cmd = await readRecordedCommand(workdir);
  const out = cmd ? recordedOutPath(cmd) : null;
  if (out === null || !existsSync(out)) {
    throw new Error(
      `no finished render in ${workdir} — run \`ossclip produce\` (or re-render in the editor) first`,
    );
  }
  const pack = await loadPublishPack(workdir);
  if (pack === null) {
    throw new Error(
      "no YouTube pack in this workdir — publish reads its captions from the pack. " +
        "Run produce with --youtube (or approve a pack in the editor) first",
    );
  }
  const receipt = await readPublishReceipt(workdir);
  if (receipt !== null && force !== true) {
    throw new Error(
      `this workdir already published on ${receipt.publishedAt} to ` +
        `${receipt.targets.map((t) => t.provider).join(", ")} — pass --force to publish again`,
    );
  }
  return { out, pack };
}

async function resolvePublishInputs(
  workdir: string,
  flags: PublishFlags,
  deps: PublishDeps,
): Promise<{
  config: OssclipConfig;
  configured: { ok: true; baseUrl: string; apiKey: string };
  out: string;
  pack: YoutubePack;
}> {
  const config = deps.config ?? loadConfig();
  const configured = publishConfigured(config, deps.env ?? process.env);
  if (!configured.ok) throw new Error(configured.message);
  const { out, pack } = await loadPublishArtifacts(workdir, flags.force);
  return { config, configured, out, pack };
}

async function pickTargetsInteractive(
  targets: PublishTarget[],
  flags: PublishFlags,
): Promise<PublishTarget[]> {
  const picked = selectTargets(targets, {
    platforms: flags.platforms,
    accounts: flags.accounts,
    all: flags.all,
  });
  if (flags.accounts || flags.all) return picked;
  const { isInteractive } = await import("./interactive/tty");
  if (!isInteractive()) {
    throw new Error(
      "no accounts selected — pass --all, --accounts <ids> or --platforms <list>. Connected:\n" +
        targets.map((t) => `  ${t.id}  ${t.provider}  ${t.name}`).join("\n"),
    );
  }
  const { multiselect, unwrap } = await import("./interactive/prompts");
  return unwrap(
    await multiselect({
      message: "Publish to which accounts?",
      options: picked.map((t) => ({ value: t, label: `${t.provider} — ${t.name}` })),
      required: true,
    }),
  ) as PublishTarget[];
}

function applyDurationCaps(picked: PublishTarget[], duration: number): PublishTarget[] {
  const violations = checkDurationCaps(picked, duration);
  if (violations.length === 0) return picked;
  for (const line of durationCapMessages(violations, duration)) console.log(line);
  const over = new Set(violations.map((v) => v.target.id));
  const kept = picked.filter((t) => !over.has(t.id));
  if (kept.length === 0) {
    throw new Error(
      `every selected channel refuses a ${formatMinSec(duration)} video — ` +
        "nothing to publish (shorten the cut, or pick channels without a duration cap)",
    );
  }
  return kept;
}

function logUploadPlan(
  posts: PublishPost[],
  when: PublishWhen,
  deliveryMode: DeliveryMode,
  plan: DeliveryPlan | null,
  capGroups: Map<number, PublishTarget[]>,
  cappedPlans: Map<number, DeliveryPlan | null>,
  masterSizeBytes: number,
): void {
  console.log(summarizePosts(posts, when));
  console.log(`▸ upload: ${describeUpload(deliveryMode, plan)}`);
  for (const [capBytes, group] of capGroups) {
    const label = [...new Set(group.map((t) => t.provider))].join(", ");
    console.log(
      `▸ upload (${label}): ${describeUpload(deliveryMode, cappedPlans.get(capBytes) ?? null)}`,
    );
    if (deliveryMode === "master" && masterSizeBytes > capBytes) {
      console.log(masterOverCapWarning(group, capBytes, masterSizeBytes));
    }
  }
}

async function confirmPublish(yes?: boolean): Promise<boolean> {
  if (yes === true) return true;
  const { isInteractive } = await import("./interactive/tty");
  if (!isInteractive()) {
    throw new Error("not a TTY — pass --yes to publish without the confirmation prompt");
  }
  const { confirm, unwrap } = await import("./interactive/prompts");
  const go = unwrap(await confirm({ message: "Send it?" }));
  if (go !== true) {
    console.log("▸ publish cancelled — nothing sent");
    return false;
  }
  return true;
}

function createEncodeProgressReporter(duration: number): {
  onProgress: (p: { outTimeSec?: number; speed?: number }) => void;
  finish: () => void;
} {
  const isTty = process.stdout.isTTY === true;
  let progressShown = false;
  let lastDecile = -1;
  return {
    onProgress: (p) => {
      const line = encodeProgressLine(duration, p);
      if (isTty) {
        progressShown = true;
        process.stdout.write(`\r${line}`);
        return;
      }
      const decile =
        p.outTimeSec !== undefined && duration > 0
          ? Math.floor((p.outTimeSec / duration) * 10)
          : 0;
      if (decile > lastDecile) {
        lastDecile = decile;
        console.log(line);
      }
    },
    finish: () => {
      if (progressShown) process.stdout.write("\n");
    },
  };
}

async function encodeDeliveryFiles(
  ensureFn: typeof ensureDeliveryFile,
  tools: { ffmpegPath: string; ffprobePath: string },
  workdir: string,
  out: string,
  duration: number,
  capGroups: Map<number, PublishTarget[]>,
): Promise<{ uploadPath: string; cappedPaths: Map<number, string> }> {
  const runEnsure = async (sizeCapBytes?: number): ReturnType<typeof ensureDeliveryFile> => {
    const reporter = createEncodeProgressReporter(duration);
    const ensured = await ensureFn(tools, workdir, out, {
      ...(sizeCapBytes !== undefined ? { sizeCapBytes } : {}),
      onStart: (name) => console.log(`▸ encoding delivery file ${name} (cached in workdir)`),
      onProgress: reporter.onProgress,
    });
    reporter.finish();
    return ensured;
  };
  const ensured = await runEnsure();
  if (!ensured.encoded && ensured.path !== out) {
    console.log(`▸ delivery file already cached — reusing ${ensured.path}`);
  }
  const cappedPaths = await encodeCappedVariants(capGroups, runEnsure);
  return { uploadPath: ensured.path, cappedPaths };
}

function logDryRun(posts: PublishPost[], when: PublishWhen): void {
  const payload = buildPostsPayload({
    posts,
    when,
    dateIso: new Date().toISOString(),
    media: { id: "<uploaded-media-id>", path: "<uploaded-media-path>" },
  });
  console.log(`\n▸ dry run — the exact /posts payload (media uploads first, then this):`);
  console.log(JSON.stringify(payload, null, 2));
}

function applySizeCaps(
  picked: PublishTarget[],
  src: Awaited<ReturnType<typeof buildDeliverySource>>,
  deliveryMode: DeliveryMode,
) {
  const filtered = filterSizeCapTargets(picked, src, deliveryMode);
  for (const u of filtered.unattainable) {
    for (const line of sizeCapUnattainableMessages(u.group, u.capBytes, u.fittedKbps, src.duration)) {
      console.log(line);
    }
  }
  if (filtered.picked.length === 0) {
    throw new Error(
      `every selected channel's size cap is unattainable for a ` +
        `${formatMinSec(src.duration)} video — nothing to publish ` +
        "(shorten the cut, or publish it manually)",
    );
  }
  return filtered;
}

function logPublishOutcome(
  baseUrl: string,
  when: PublishWhen,
  pickedCount: number,
  postIds: string[],
): void {
  const where = baseUrl.replace(/\/+$/, "");
  console.log(
    when.kind === "now"
      ? `✓ published to ${pickedCount} account(s)`
      : `✓ scheduled for ${when.iso} on ${pickedCount} account(s)`,
  );
  if (postIds.length > 0) console.log(`  posts: ${postIds.join(", ")}`);
  console.log(`  track it: ${where}/launches`);
}

export async function runPublish(
  workdir: string,
  flags: PublishFlags,
  deps: PublishDeps = {},
): Promise<void> {
  const { config, configured, out, pack } = await resolvePublishInputs(workdir, flags, deps);
  const provider =
    deps.provider ?? createPostizProvider({ baseUrl: configured.baseUrl, apiKey: configured.apiKey });
  const tools = { ffmpegPath: config.ffmpegPath, ffprobePath: config.ffprobePath };
  const masterProbe = await (deps.probeVideo ?? probe)(tools, out);
  const deliveryMode = flags.delivery ?? "auto";
  const src = await buildDeliverySource(out, masterProbe);

  const pickedDuration = applyDurationCaps(
    await pickTargetsInteractive(await provider.listTargets(), flags),
    masterProbe.duration,
  );
  const filtered = applySizeCaps(pickedDuration, src, deliveryMode);
  const plan = deliveryMode === "master" ? null : deliveryEncodePlan(src);
  const when: PublishWhen = flags.at ? { kind: "at", iso: flags.at } : { kind: "now" };
  const posts = buildPublishPosts(pack, filtered.picked, { youtubePrivacy: flags.youtubePrivacy });
  logUploadPlan(posts, when, deliveryMode, plan, filtered.capGroups, filtered.cappedPlans, src.sizeBytes);

  if (flags.dryRun === true) return logDryRun(posts, when);
  if (!(await confirmPublish(flags.yes))) return;

  const { uploadPath, cappedPaths } =
    deliveryMode === "auto"
      ? await encodeDeliveryFiles(
          deps.ensureDelivery ?? ensureDeliveryFile,
          tools,
          workdir,
          out,
          masterProbe.duration,
          filtered.capGroups,
        )
      : { uploadPath: out, cappedPaths: new Map<number, string>() };

  console.log(`▸ uploading ${uploadPath} to Postiz...`);
  const result = await publishAndWriteReceipt(provider, workdir, {
    videoPath: uploadPath,
    posts,
    cappedPaths,
    when,
  });
  logPublishOutcome(configured.baseUrl, when, filtered.picked.length, result.postIds);
}
