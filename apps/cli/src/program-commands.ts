import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { Command } from "commander";
import { z } from "zod/v4";
import { CleanupLevelSchema, COVER_MAX_WORDS, buildCutCandidates } from "@ossclip/core";
import { STUDIO_ENTRY, resolveRemotionCliPackage } from "@ossclip/renderer";
import { ExportFormatSchema, runAnalyze } from "./analyze";
import { registerVcCommands } from "./program-vc-commands";
import { expandHome } from "./paths";
import { phaseBucketProps } from "./phase-timing";
import { produce } from "./produce";
import { accountsFlag, atFlag, deliveryFlag, platformsFlag, youtubePrivacyFlag } from "./publish";
import {
  addWhisperOptions,
  parseWhisperFlags,
  reenterProgramArgv,
  resolveWorkdirArgument,
} from "./program-helpers";
import {
  type bootstrapTelemetry,
  durationBucket,
  loadState,
  saveState,
  telemetryOffReason,
} from "./telemetry";

async function resolveSeparateVideoPath(video: string | undefined): Promise<string> {
  if (video) {
    const resolved = resolve(expandHome(video));
    if (!existsSync(resolved)) throw new Error(`no such file: ${resolved}`);
    return resolved;
  }
  const { isInteractive } = await import("./interactive/tty");
  if (!isInteractive()) {
    throw new Error("missing required argument 'video' — the video file to separate");
  }
  const { scanVideos } = await import("./media");
  const candidateDirs = [process.cwd(), "E:\\Youtube", resolve(process.cwd(), "..")];
  const videos = scanVideos(candidateDirs);
  if (videos.length === 0) throw new Error("no video files found in the current directory");
  const { select, unwrap } = await import("./interactive/prompts");
  const chosen = unwrap(
    await select({
      message: "Select video to separate",
      options: videos.slice(0, 15).map((v) => ({ value: v.path, label: v.label })),
    }),
  ) as string;
  return resolve(chosen);
}

async function runSeparateCommand(
  video: string | undefined,
  opts: { silentOut?: string; audioOut?: string },
): Promise<void> {
  const [{ loadConfig, run }, { separateArgs, defaultSeparatePaths }, { renderCommand }] =
    await Promise.all([
      import("@ossclip/core"),
      import("./media"),
      import("./interactive/render"),
    ]);
  const ffmpeg = loadConfig().ffmpegPath || "ffmpeg";
  const videoPath = await resolveSeparateVideoPath(video);
  const defaults = defaultSeparatePaths(videoPath);
  const silentOut = opts.silentOut ? resolve(expandHome(opts.silentOut)) : defaults.silent;
  const audioOut = opts.audioOut ? resolve(expandHome(opts.audioOut)) : defaults.audio;
  const { videoArgs, audioArgs } = separateArgs(videoPath, silentOut, audioOut);
  console.log(`\n▸ exporting silent video:\n    ${renderCommand(["ffmpeg", ...videoArgs])}`);
  await run(ffmpeg, videoArgs);
  console.log(`▸ exporting audio:\n    ${renderCommand(["ffmpeg", ...audioArgs])}\n`);
  await run(ffmpeg, audioArgs);
  console.log(`✔ separated:\n  video: ${silentOut}\n  audio: ${audioOut}\n`);
}

export function registerSecondaryCommands(
  program: Command,
  telemetry: ReturnType<typeof bootstrapTelemetry>,
  envFiles: string[],
): void {
  const transcribeCmd = program
    .command("transcribe")
    .description("run the pipeline up to the transcript and cut report, no render")
    .argument("<input>", "input video file")
    .option("--cleanup <level>", "exact | light | standard | aggressive | tight", "standard")
    .option("--transcript <path>", "inject a transcript JSON instead of running whisper")
    .option("--noise-db <db>", "override the measured silence threshold, e.g. -30", parseFloat)
    .option("--workdir <dir>", "cache/work directory")
    .option("--json", "print machine-readable JSON (workdir, indexed words, cut candidates) to stdout", false);
  addWhisperOptions(transcribeCmd, true);
  transcribeCmd
    .action(async (input: string, opts) => {
      const cleanup = CleanupLevelSchema.parse(opts.cleanup);
      const result = await produce(input, {
        captionRetime: opts.captionRetime,
        cleanup,
        transcript: opts.transcript,
        render: false,
        mezzanine: false,
        noLlm: true,
        workdir: opts.workdir,
        noiseDb: opts.noiseDb,
        whisperModel: opts.whisperModel,
        // Same guard as produce's: empty must error, not become a bare `-l`.
        whisperTranslate: opts.whisperTranslate === true,
        ...parseWhisperFlags(opts),
      });
      if (opts.json === true) {
        const transcriptPath = join(result.workdir, "transcript.json");
        const prodPath = join(result.workdir, "production.json");
        const transcript = existsSync(transcriptPath) ? JSON.parse(readFileSync(transcriptPath, "utf8")) : { words: [] };
        const prod = existsSync(prodPath) ? JSON.parse(readFileSync(prodPath, "utf8")) : null;
        const cutCandidates = prod?.cutlist ? buildCutCandidates(prod.cutlist, transcript) : [];
        const indexedWords = Array.isArray(transcript.words)
          ? transcript.words.map((w: { text: string; start: number; end: number }, i: number) => ({ i, ...w }))
          : [];
        console.log(JSON.stringify({
          workdir: result.workdir,
          sourceDurationSec: result.sourceDurationSec,
          wordCount: indexedWords.length,
          words: indexedWords,
          cutCandidates,
        }, null, 2));
      }
      telemetry.record("transcribe_completed", {
        cleanup_level: cleanup,
        source_duration_bucket: durationBucket(result.sourceDurationSec),
      });
      await telemetry.flush();
    });

  program
    // American spelling is primary (house style, 2026-08-12); the British
    // alias stays because a command someone has already learned must not
    // become an "unknown command" over an s/z.
    .command("analyze")
    .alias("analyse")
    .description(
      "analyze a take and export the planned cuts as labelled NLE markers — no render, no LLM " +
        "(FCPXML imports into Resolve and Premiere; review the markers, then cut in your own editor)",
    )
    .argument("<input>", "input video file (or a folder of clips)")
    .option(
      "--format <format>",
      "export format: fcpxml (Final Cut Pro) | premiere-xml (Premiere markers) | " +
        "premiere-project (Premiere, cuts applied + camera keyframes + .srt captions sidecar) | " +
        "resolve-edl (Resolve coloured timeline markers — its fcpxml import drops markers) | " +
        "cut-clip (the cut as an .mp4 at source resolution + a .words.json of caption word times on its clock; single input file only)",
      "fcpxml",
    )
    .option("--out <path>", "export file path (default: <input>.<format>)")
    .option("--cleanup <level>", "exact | light | standard | aggressive | tight", "standard")
    .option("--transcript <path>", "inject a transcript JSON instead of running whisper")
    .option("--noise-db <db>", "override the measured silence threshold, e.g. -30", parseFloat)
    .option("--workdir <dir>", "cache/work directory")
    .option("--whisper-model <name>", "transcription model for this run, e.g. base.en | small.en")
    .option(
      "--whisper-language <code>",
      "transcription language code for a multilingual model, e.g. ur | de | auto (whisper defaults to en)",
    )
    .option(
      "--whisper-backend <backend>",
      // Same sentence as produce's, deliberately: `transcribe` is the command
      // a user drives while SETTING remote transcription up, so the half that
      // says the URL is the real switch cannot be the half that is dropped here.
      "local | remote. local (default) runs whisper.cpp on this machine; remote posts the " +
        "audio to the OpenAI-compatible server in OSSCLIP_WHISPER_URL (config: whisperUrl) — " +
        "configuring that URL already implies remote, so this flag is mainly `local` to opt out",
    )
    .option(
      "--blooper-marker <word>",
      "mark the flubbed take wherever you say this word out loud (e.g. blooper). Off unless given",
    )
    .option(
      "--collapse-retakes",
      "legacy no-op: retake marking runs automatically with --blooper-marker",
      false,
    )
    .option("--sort <order>", "folder input: clip order, name | mtime", "name")
    .action(async (input: string, opts, command) => {
      const cleanup = CleanupLevelSchema.parse(opts.cleanup);
      // Same parse-don't-coerce guard as --source-fit: a typo'd format must
      // error naming the flag, never silently export a different file.
      const format = ExportFormatSchema.parse(opts.format);
      try {
        const result = await runAnalyze(input, {
          cleanup,
          format,
          out: opts.out,
          transcript: opts.transcript,
          workdir: opts.workdir,
          noiseDb: opts.noiseDb,
          whisperModel: opts.whisperModel,
          ...parseWhisperFlags(opts),
          blooperMarker: opts.blooperMarker,
          collapseRetakes: opts.collapseRetakes,
          sort: opts.sort === "mtime" ? "mtime" : "name",
          sortExplicit: command.getOptionValueSource("sort") === "cli",
        });
        // Counts, buckets and names only (§134) — the format is an enum name,
        // never a path; per-phase buckets ride along like produce's.
        telemetry.record("analyze_completed", {
          format,
          cleanup_level: cleanup,
          source_duration_bucket: durationBucket(result.sourceDurationSec),
          markers: result.markerCount,
          kept_pauses: result.pauseCount,
          ...phaseBucketProps(result.phaseTimings),
        });
      } catch (err) {
        // Constructor name only, like produce_failed: messages quote paths.
        telemetry.record("analyze_failed", {
          error_class: err instanceof Error ? err.constructor.name : "NonError",
        });
        throw err;
      } finally {
        await telemetry.flush();
      }
    });

  program
    .command("separate")
    .description("split a video into a silent video and an audio file (for external enhancement)")
    .argument("[video]", "path to video file")
    .option("--silent-out <path>", "output path for the silent video (default: <base>_silent.<ext>)")
    .option("--audio-out <path>", "output path for the audio (default: <base>_audio.mp3)")
    .action(async (video: string | undefined, opts: { silentOut?: string; audioOut?: string }) => {
      await runSeparateCommand(video, opts);
    });

  program
    .command("combine")
    .description(
      "combine a silent video with an enhanced audio track (non-interactive when both paths are given); " +
        "with missing args on a TTY, opens the interactive combine & produce wizard",
    )
    .argument("[video]", "path to video file")
    .argument("[audio]", "path to enhanced audio file")
    .option("-o, --out <path>", "output video path (default: <base>_combined.<ext>)")
    .action(async (video?: string, audio?: string, opts: { out?: string } = {}) => {
      const [{ isInteractive }, { loadConfig, run }, { combineArgs, defaultCombinePath }] =
        await Promise.all([
          import("./interactive/tty"),
          import("@ossclip/core"),
          import("./media"),
        ]);

      // Both paths supplied → pure mux, print the result, exit. Works with
      // or without a TTY; the wizard handoff is only for the interactive
      // partial-args path below.
      if (video !== undefined && audio !== undefined) {
        const videoPath = resolve(expandHome(video));
        const audioPath = resolve(expandHome(audio));
        if (!existsSync(videoPath)) throw new Error(`no such file: ${videoPath}`);
        if (!existsSync(audioPath)) throw new Error(`no such file: ${audioPath}`);
        const outPath = opts.out
          ? resolve(expandHome(opts.out))
          : defaultCombinePath(videoPath);
        const cfg = loadConfig();
        const ffmpeg = cfg.ffmpegPath || "ffmpeg";
        const args = combineArgs(videoPath, audioPath, outPath);
        const { renderCommand } = await import("./interactive/render");
        console.log(`\n▸ combining:\n    ${renderCommand(["ffmpeg", ...args])}\n`);
        await run(ffmpeg, args);
        console.log(`✔ combined video created: ${outPath}\n`);
        return;
      }

      if (!isInteractive()) {
        throw new Error(
          "ossclip combine needs both <video> and <audio> when non-interactive " +
            "(or run it on a TTY for the interactive wizard)",
        );
      }
      const { combineWizard } = await import("./interactive/combine-wizard");
      const argv = await combineWizard({ video, audio });
      await reenterProgramArgv(program, argv);
    });

  program
    .command("studio")
    .description("open studio on a produced composition (visual debugging)")
    .argument("<renderProps>", "path to a work dir's render-props.json")
    .option("--video-dir <dir>", "directory containing the source video (public dir)")
    .action(async (renderProps: string, opts) => {
      // expandHome before resolve on both user-typed paths (2026-08-16 rule,
      // paths.ts) — a `~/` here must not resolve against cwd.
      const propsPath = resolve(expandHome(renderProps));
      const publicDir = opts.videoDir ? resolve(expandHome(opts.videoDir)) : dirname(propsPath);
      // Resolve studio CLI through module resolution instead of spawning
      // `pnpm` — a global `npm i -g ossclip` has no pnpm and no workspace, and
      // Windows would need the .cmd shim. `@remotion/cli` is a dependency of
      // @ossclip/renderer, so resolving from THERE works in both a clone and a
      // published install, on every OS, run via the node that's running us.
      const { createRequire } = await import("node:module");
      let remotionCliJs: string;
      try {
        const require = createRequire(import.meta.url);
        const rendererDir = dirname(require.resolve("@ossclip/renderer/package.json"));
        const cliPkgPath = resolveRemotionCliPackage();
        const cliPkg = JSON.parse(readFileSync(cliPkgPath, "utf8")) as {
          bin: string | Record<string, string>;
        };
        const binRel = typeof cliPkg.bin === "string" ? cliPkg.bin : cliPkg.bin.remotion;
        if (!binRel) throw new Error("no remotion bin entry");
        remotionCliJs = join(dirname(cliPkgPath), binRel);
      } catch {
        throw new Error(
          "couldn't resolve @remotion/cli — in a clone, run `pnpm install` first",
        );
      }
      const child = spawn(
        process.execPath,
        [remotionCliJs, "studio", STUDIO_ENTRY, `--props=${propsPath}`, `--public-dir=${publicDir}`],
        { stdio: "inherit" },
      );
      child.on("error", (e) => {
        console.error(`✗ failed to start studio: ${e.message}`);
        process.exit(1);
      });
      child.on("exit", (code) => process.exit(code ?? 0));
    });

  program
    .command("edit")
    .description("open the editing page on a produced workdir")
    // OPTIONAL since R17 §83: with no argument the editor opens on a project
    // picker — recent produce runs plus a folder browser — and the top bar's
    // Open button switches projects without restarting the server.
    .argument("[workdir]", "a work directory containing render-props.json")
    .option("--port <n>", "port to listen on", (v) => Number.parseInt(v, 10), 5174)
    .option("--no-open", "do not open a browser")
    .action(async (workdir: string | undefined, opts, command: Command) => {
      const { startEditServer, resolveEditorPageDir } = await import("./edit");
      // An npm install ships the page prebuilt (editor-dist/); a clone builds
      // it once with `pnpm build`. A server that starts fine but 404s every
      // page request is the worst version of missing — fail loudly with the
      // fix instead.
      const pageDir = resolveEditorPageDir();
      if (pageDir === null) {
        throw new Error(
          "editor UI isn't built yet — run `pnpm build` " +
            "(or `pnpm --filter @ossclip/editor build`) once, then re-run `ossclip edit`.",
        );
      }

      // With no argument the editor opens on its own project picker (R17 §83).
      // With one, resolve what the user MEANT: `ossclip edit <video folder>`
      // was the reported failure, and produce's output lives one level down.
      const target =
        workdir === undefined ? undefined : await resolveWorkdirArgument(workdir, "edit");

      // A busy port is not a crash. `openEditServer` owns the whole ladder —
      // attach to our own editor already serving THIS project, prompt about
      // one serving another, step around a stranger — and it needs to know
      // whether the port was TYPED: someone who passes `--port` has a reason
      // for that number (a bookmark, a tunnel), so their run refuses rather
      // than silently landing somewhere else. `getOptionValueSource` is the
      // same "did the user type it" test `--sort` uses.
      const { launchEditorServer } = await import("./interactive/offer-editor");
      const url = await launchEditorServer(
        target,
        { port: opts.port, pinned: command.getOptionValueSource("port") === "cli" },
        pageDir,
      );
      if (url === null) return;
      if (opts.open) {
        const { openInBrowser } = await import("./open");
        openInBrowser(url);
      }
      // Fire-and-forget on purpose: the server keeps the process alive for
      // the request's lifetime, and awaiting here would put a metrics POST
      // between the user and their browser opening (FINDINGS §134).
      telemetry.record("editor_opened", {});
      void telemetry.flush();
    });

  program
    .command("cover")
    .description(
      "regenerate a produced workdir's cover image — a new headline or a new frame, " +
        "in seconds, with no video re-render",
    )
    // Optional, like `edit`'s: with no argument this resolves the run under
    // the CURRENT directory, so `cd`-ing to the video's folder is enough.
    .argument("[workdir]", "a work directory, or the folder you produced in")
    .option(
      "--text <headline>",
      `banner headline. Capped at ${COVER_MAX_WORDS} words like produce's (§35), and the ` +
        "trimmed result is printed. Omitted keeps the headline this cover already has",
    )
    .option(
      "--at <seconds>",
      "take the frame from this timestamp. Omitted re-uses the still the last cover was " +
        "built from — the cheap path, which runs no ffmpeg at all",
    )
    .option(
      "--from <video>",
      "which video --at reads: `final` (default) is the FINISHED render, so the frame " +
        "carries the burned-in captions, graphics and watermark; `source` is the original " +
        "take, framed the way produce framed it",
      "final",
    )
    .option(
      "--out <path>",
      "write the JPEG here for THIS run only; a one-off destination that does not change " +
        "where this project's cover lives (that stays where this workdir's last cover went, " +
        "else <out>.cover.jpg)",
    )
    .action(async (workdir: string | undefined, opts) => {
      const { parseCoverFlags, regenerateCover } = await import("./cover");
      // Parsed before anything touches disk: a typo'd `--from finall` must be
      // an error naming the flag, not a cover quietly rebuilt from the wrong
      // video (the --source-fit rule above).
      const flags = parseCoverFlags(opts);

      // The `edit` action's ladder, literally the same one: produce writes
      // into <video's folder>/.ossclip/<name>/, and `ossclip cover
      // ~/Downloads/MyClips` has to find that nested run exactly as `edit`
      // does. With no argument, the current directory is the target.
      const target = await resolveWorkdirArgument(workdir ?? ".", "cover");

      // A thin shell by design: every decision lives in regenerateCover, so
      // the editor's /api/cover/regenerate is the same code and not a second
      // spelling of it.
      await regenerateCover(target, {
        text: flags.text,
        atSec: flags.atSec,
        from: flags.from,
        // Raw: `coverDestination` owns the tilde expansion and the cwd
        // anchor, so there is one site applying `expandHome` to the user half.
        outPath: flags.outPath,
      });
    });

  program
    .command("publish")
    .description(
      "push the finished render to your social accounts through your own self-hosted " +
        "Postiz instance — now, or scheduled with --at",
    )
    // Optional like `edit`'s and `cover`'s: no argument resolves the run
    // under the CURRENT directory.
    .argument("[workdir]", "a work directory, or the folder you produced in")
    .option(
      "--at <iso>",
      "schedule instead of publishing now — an ISO-8601 time in the future " +
        "(e.g. 2026-09-01T08:00:00+02:00)",
      // Wrapped: commander's parseArg passes (value, previous), and atFlag's
      // second parameter is its injectable clock — not a place for `previous`.
      (v: string) => atFlag(v),
    )
    .option(
      "--platforms <list>",
      "only these platforms, comma-separated (linkedin,instagram,tiktok,x,facebook,youtube)",
      platformsFlag,
    )
    .option("--accounts <ids>", "explicit Postiz integration ids, comma-separated (the no-TTY path)", accountsFlag)
    .option("--all", "every connected account (after --platforms, when both are given)", false)
    .option("--dry-run", "print the targets and the exact payload; send nothing", false)
    .option("-y, --yes", "skip the confirmation prompt", false)
    .option("--force", "publish again even though this workdir already has a publish receipt", false)
    .option(
      "--youtube-privacy <level>",
      "YouTube visibility: private (default), unlisted or public",
      youtubePrivacyFlag,
    )
    .option(
      "--delivery <mode>",
      "what to upload — auto: a ≤1080p ~10 Mbps delivery encode, built once and " +
        "cached in the workdir; master: the untouched render",
      deliveryFlag,
      "auto",
    )
    .action(async (workdir: string | undefined, opts) => {
      const [{ runPublish }, target] = await Promise.all([
        import("./publish"),
        resolveWorkdirArgument(workdir ?? ".", "publish"),
      ]);
      await runPublish(target, {
        at: opts.at,
        platforms: opts.platforms,
        accounts: opts.accounts,
        all: opts.all,
        dryRun: opts.dryRun,
        yes: opts.yes,
        force: opts.force,
        // Validated by youtubePrivacyFlag at parse time; undefined means the
        // payload's own safe default (private).
        youtubePrivacy: opts.youtubePrivacy,
        delivery: opts.delivery,
      });
      telemetry.record("publish_run", {
        scheduled: opts.at !== undefined,
        dry_run: opts.dryRun === true,
      });
      await telemetry.flush();
    });

  program
    .command("setup")
    .description(
      "install everything ossclip needs (ffmpeg, whisper.cpp, the transcription model) " +
        "into ~/.ossclip — the one-command onboarding on macOS, Linux, and Windows",
    )
    .option("--model <name>", "transcription model to download (default: config, i.e. small.en)")
    .option("--skip-llm", "don't ask about an LLM provider (only --produce needs one)", false)
    .option("--force", "re-download the pieces setup manages, even if present", false)
    .option("-y, --yes", "no questions — accept the plan and skip the provider prompt", false)
    .action(async (opts) => {
      if (envFiles.length > 0) console.log(`▸ env: ${envFiles.join(", ")}`);
      const { setup } = await import("./setup/setup");
      const summary = await setup({ model: opts.model, skipLlm: opts.skipLlm, force: opts.force, yes: opts.yes });
      telemetry.record("setup_completed", {
        steps_total: summary.stepsTotal,
        steps_satisfied: summary.stepsSatisfied,
        steps_failed: summary.stepsFailed,
      });
      await telemetry.flush();
    });

  program
    .command("doctor")
    .description("check every prerequisite and print the exact fix for anything missing")
    .action(async () => {
      // Env files are loaded at module top (R16 §77) — BEFORE this runs — so a
      // provider key living in a `.env` is visible here, not a false negative.
      if (envFiles.length > 0) console.log(`▸ env: ${envFiles.join(", ")}`);
      const [{ runDoctor, formatDoctor, realProbes }, { resolveEditorPageDir }, { loadConfig }] =
        await Promise.all([
          import("./doctor"),
          import("./edit"),
          import("@ossclip/core"),
        ]);
      const checks = await runDoctor(loadConfig(), realProbes(resolveEditorPageDir()));
      console.log(formatDoctor(checks));
      const passedCount = checks.filter((c) => c.ok).length;
      telemetry.record("doctor_run", {
        checks_total: checks.length,
        checks_passed: passedCount,
        checks_failed: checks.length - passedCount,
      });
      await telemetry.flush();
      if (checks.some((c) => !c.ok)) process.exit(1);
    });

  program
    .command("telemetry")
    .description("show or change anonymous usage telemetry — on | off | status")
    .argument("[action]", "on | off | status (default: status)")
    .action(async (action: string | undefined) => {
      // Parsed, not coerced (§93a shape): `ossclip telemetry offf` must be a
      // loud error naming the typo, never a silent status print.
      const parsed = z.enum(["on", "off", "status"]).parse(action ?? "status");
      // A fresh load, not the bootstrap instance's state: with the
      // placeholder key bootstrap never reads the file, but an EXPLICIT
      // on/off is the user asking for a persisted preference — it must land
      // in ~/.ossclip/telemetry.json either way, ready for a keyed build.
      const state = loadState();
      if (parsed === "off") {
        state.enabled = false;
        saveState(state);
        console.log("✓ telemetry off — nothing will be sent (saved in ~/.ossclip/telemetry.json)");
        return;
      }
      if (parsed === "on") {
        state.enabled = true;
        saveState(state);
        console.log(
          "✓ telemetry on — anonymous usage events only; see the README's Telemetry section",
        );
        return;
      }
      const reason = telemetryOffReason(process.env, state);
      if (reason === null) {
        console.log("telemetry: enabled (anonymous usage events only)");
      } else {
        // Name the switch that WON, not just the state — three different
        // offs (env, standard env, config) all look identical otherwise, and
        // "why is it still off?" needs the answer.
        const why: Record<typeof reason, string> = {
          "placeholder-key":
            "this build ships without a telemetry key — nothing is ever sent or stored",
          env: `OSSCLIP_TELEMETRY=${process.env.OSSCLIP_TELEMETRY} in the environment`,
          "do-not-track": `DO_NOT_TRACK=${process.env.DO_NOT_TRACK} in the environment`,
          config: "`ossclip telemetry off` (saved in ~/.ossclip/telemetry.json)",
        };
        console.log(`telemetry: disabled — ${why[reason]}`);
      }
      console.log(`anonymous id: ${state.anonymousId}`);
    });


  registerVcCommands(program);
}
