import { describe, expect, it } from "vite-plus/test";
import { audioWorkflowOptions } from "../src/interactive/audio-workflow";
import { menuArgv } from "../src/interactive/menu";
import { produceArgv, type ProduceAnswers } from "../src/interactive/produce-argv";
import { colorGradeChoices, extrasFor } from "../src/interactive/produce-wizard-options";
import { jumpCutsFlag, reviewFlag } from "../src/produce";
import {
  RESOLUTION_OPTIONS,
  createInitialWizardState,
  wizardReducer,
} from "../src/ui/ink/produce-wizard-state";

const answers = (over: Partial<ProduceAnswers> = {}): ProduceAnswers => ({
  input: "./take.mp4",
  aspect: "9:16",
  cleanup: "standard",
  graphics: false,
  extras: {},
  ...over,
});

/**
 * Parses wizard argv with the REAL program — `buildProgram()` from
 * src/program.ts — and captures the options object `produce`'s action would
 * receive, with only that action's effect stubbed out.
 *
 * This used to hand-declare thirteen options mirroring index.ts. A replica
 * drifts silently: rename `--whisper-model` in index.ts and the wizard keeps
 * emitting the old spelling, the replica keeps accepting it, this passes, and
 * the shipped CLI breaks. Parsing against the real thing is the only shape
 * where that is unrepresentable.
 */
const parse = async (argv: string[]): Promise<Record<string, unknown>> => {
  const { buildProgram } = await import("../src/program");
  const program = buildProgram();
  // Drift must fail as a named test, not as process.exit(1) inside the vitest
  // worker — and commander's own "error: unknown option" is not this suite's
  // output. Applied to the subcommands too: they were created before these
  // calls, so they do not inherit them.
  for (const cmd of [program, ...program.commands]) {
    cmd.exitOverride();
    cmd.configureOutput({ writeErr() {} });
  }
  let captured: Record<string, unknown> = {};
  const produce = program.commands.find((c) => c.name() === "produce");
  if (produce === undefined) throw new Error("the real program has no `produce` command");
  // Replaces the action handler commander already holds: every option
  // definition, parser and default above it is the shipped one.
  produce.action((input: string | undefined, opts: Record<string, unknown>) => {
    captured = {
      input,
      ...opts,
      // The jump-cuts tri-state's typed-vs-default distinction is invisible
      // in the VALUE — `--no-jump-cuts`'s key defaults true — so the harness
      // records commander's source verdict too: the exact second input
      // jumpCutsFlag consumes in the real action.
      jumpCutsTyped: produce.getOptionValueSource("jumpCuts") === "cli",
    };
  });
  await program.parseAsync(["node", "clipyk", ...argv]);
  return captured;
};

describe("wizard argv survives the real commander parse", () => {
  it("a bare run reaches produce with every default intact", async () => {
    const opts = await parse(produceArgv(answers()));
    expect(opts.input).toBe("./take.mp4");
    expect(opts.aspect).toBe("9:16");
    expect(opts.cleanup).toBe("standard");
    expect(opts.produce).toBe(false);
    expect(opts.sourceFit).toBe("cover");
    expect(opts.collapseRetakes).toBe(false);
    // The 2026-09-28 cover flip, in the one place it has to hold: the wizard
    // emits no cover flag at all, so "every default intact" for a wizard run
    // means cover: false — no image written beside the video.
    expect(opts.cover).toBe(false);
    // Tri-state, proven against the real program: an untyped watermark must
    // reach produce as undefined ("let the config decide"), which is what
    // the positive-before-negative option declaration exists to guarantee.
    expect(opts.watermark).toBeUndefined();
    // Same declaration shape for captions: untyped must be undefined ("the
    // default, ON") — a bare-boolean default here would make the pin unable
    // to tell "not typed" from a typed --captions.
    expect(opts.captions).toBeUndefined();
    // The jump-cuts pair CANNOT share one key (the positive is spelled
    // --add-jump-cuts), so untyped looks like this: addJumpCuts undefined,
    // jumpCuts filled with commander's --no-* default TRUE — and only the
    // recorded source verdict says it wasn't typed. jumpCutsFlag turns
    // exactly this shape back into "auto".
    expect(opts.addJumpCuts).toBeUndefined();
    expect(opts.jumpCuts).toBe(true);
    expect(opts.jumpCutsTyped).toBe(false);
    // The youtube tri-state, same declaration shape as watermark: untyped
    // must reach produce as undefined ("let the config decide"), and the
    // portrait as undefined ("the config's path, if any").
    expect(opts.youtube).toBeUndefined();
    expect(opts.portrait).toBeUndefined();
  });

  it("every tier-2 extra lands on the option commander names", async () => {
    const opts = await parse(
      produceArgv(
        answers({
          graphics: true,
          intent: "agents 101",
          out: "./short.mp4",
          aspect: "16:9",
          resolution: "2160",
          cleanup: "aggressive",
          extras: {
            clip: 60,
            sourceFit: "contain",
            colorGrade: "teal-orange",
            speaker: "Ahsan",
            dictionary: "clipyk, Genkit",
            whisperModel: "medium.en",
            whisperLanguage: "ur",
            groq: true,
            whisperTranslate: true,
            blooperMarker: "blooper",
            sourceIsEdited: true,
            captions: false,
            watermark: true,
            jumpCuts: false,
            zoom: false,
            redact: true,
            redactPii: true,
            redactStyle: "pixelate",
            redactText: ["acme.dev", "sk-live-"],
            cover: "./short.cover.jpg",
            coverStyle: "pill",
            youtube: true,
            portrait: "/me.jpg",
            llm: "claude-cli",
          },
        }),
      ),
    );
    expect(opts).toMatchObject({
      input: "./take.mp4",
      out: "./short.mp4",
      aspect: "16:9",
      resolution: "2160",
      cleanup: "aggressive",
      produce: true,
      intent: "agents 101",
      clip: 60,
      sourceFit: "contain",
      colorGrade: "teal-orange",
      speaker: "Ahsan",
      dictionary: "clipyk, Genkit",
      whisperModel: "medium.en",
      whisperLanguage: "ur",
      groq: true,
      whisperTranslate: true,
      blooperMarker: "blooper",
      sourceIsEdited: true,
      captions: false,
      watermark: true,
      // The wizard's --no-jump-cuts landing on commander's own key.
      jumpCuts: false,
      zoom: false,
      redact: true,
      redactPii: true,
      redactStyle: "pixelate",
      redactText: ["acme.dev", "sk-live-"],
      cover: "./short.cover.jpg",
      coverStyle: "pill",
      youtube: true,
      portrait: "/me.jpg",
      llm: "claude-cli",
    });
  });

  it("elides default coverStyle (banner), redactStyle (blur), and resolution (1080)", () => {
    expect(
      produceArgv(
        answers({
          resolution: "1080",
          extras: {
            cover: "./take.cover.jpg",
            coverStyle: "banner",
            redact: true,
            redactStyle: "blur",
          },
        }),
      ),
    ).toEqual(["produce", "./take.mp4", "--cover", "./take.cover.jpg", "--redact"]);
  });

  it("round-trips auto and 1440 resolution choices", async () => {
    for (const res of ["auto", "1440", "2160", "720"] as const) {
      const opts = await parse(produceArgv(answers({ resolution: res })));
      expect(opts.resolution).toBe(res);
    }
  });

  it("reviewFlag resolves {render, openEditor} — passthrough off, forced on, loud contradiction", () => {
    // No --review: everything passes through untouched, tri-state included.
    expect(reviewFlag(false, true, undefined)).toEqual({ render: true, openEditor: undefined });
    expect(reviewFlag(false, false, false)).toEqual({ render: false, openEditor: false });
    expect(reviewFlag(false, true, true)).toEqual({ render: true, openEditor: true });
    // --review implies --no-render and forces the editor open.
    expect(reviewFlag(true, true, undefined)).toEqual({ render: false, openEditor: true });
    // --review --no-render: agreement, not a contradiction.
    expect(reviewFlag(true, false, undefined)).toEqual({ render: false, openEditor: true });
    // --review --open-editor: also agreement.
    expect(reviewFlag(true, true, true)).toEqual({ render: false, openEditor: true });
    // Reviewing IS opening the editor — jumpCutsFlag's contradiction posture.
    expect(() => reviewFlag(true, true, false)).toThrow(/--review contradicts --no-open-editor/);
  });

  it("--plan-only implies --no-render without forcing the editor open", async () => {
    const opts = await parse(["produce", "./take.mp4", "--plan-only", "--no-open-editor"]);
    expect(opts.planOnly).toBe(true);
    expect(
      reviewFlag(
        false,
        opts.planOnly === true ? false : opts.render !== false,
        opts.openEditor as boolean | undefined,
      ),
    ).toEqual({
      render: false,
      openEditor: false,
    });
  });

  it("typing both jump-cut flags errors instead of picking a winner", async () => {
    // Commander accepts both (they are separate keys — the pair can't share
    // one); the refusal is jumpCutsFlag's, on the values that parse yields.
    const opts = await parse(["produce", "./take.mp4", "--add-jump-cuts", "--no-jump-cuts"]);
    expect(opts.addJumpCuts).toBe(true);
    expect(opts.jumpCutsTyped).toBe(true);
    expect(() =>
      jumpCutsFlag(opts.addJumpCuts as boolean | undefined, opts.jumpCutsTyped as boolean),
    ).toThrow(/--add-jump-cuts contradicts --no-jump-cuts/);
  });

  it("lists captionTheme and choreographCaptions in the extras menu and round-trips both flags", async () => {
    for (const graphics of [false, true]) {
      const themeEntry = extrasFor(graphics).find((e) => e.value === "captionTheme");
      expect(themeEntry?.hint).toBe("--caption-theme");
      const choreoEntry = extrasFor(graphics).find((e) => e.value === "choreographCaptions");
      expect(choreoEntry?.hint).toBe("--choreograph-captions");
    }
    expect(produceArgv(answers({ extras: { captionTheme: "founder" } }))).toEqual([
      "produce",
      "./take.mp4",
      "--caption-theme",
      "founder",
    ]);
    expect(produceArgv(answers({ extras: { captionTheme: "default" } }))).toEqual([
      "produce",
      "./take.mp4",
    ]);
    expect(produceArgv(answers({ extras: { choreographCaptions: true } }))).toEqual([
      "produce",
      "./take.mp4",
      "--choreograph-captions",
    ]);
    expect(produceArgv(answers({ extras: { choreographCaptions: false } }))).toEqual([
      "produce",
      "./take.mp4",
    ]);
    const opts = await parse(
      produceArgv(
        answers({
          extras: {
            captionTheme: "punch",
            choreographCaptions: true,
          },
        }),
      ),
    );
    expect(opts.captionTheme).toBe("punch");
    expect(opts.choreographCaptions).toBe(true);
  });

  it("lists audioEnhance in the extras menu and round-trips --audio-enhance", async () => {
    for (const graphics of [false, true]) {
      const entry = extrasFor(graphics).find((e) => e.value === "audioEnhance");
      expect(entry?.hint).toBe("--audio-enhance");
    }
    expect(produceArgv(answers({ extras: { audioEnhance: "off" } }))).toEqual([
      "produce",
      "./take.mp4",
    ]);
    expect(produceArgv(answers({ extras: { audioEnhance: "studio" } }))).toEqual([
      "produce",
      "./take.mp4",
      "--audio-enhance",
      "studio",
    ]);
    const opts = await parse(produceArgv(answers({ extras: { audioEnhance: "studio" } })));
    expect(opts.audioEnhance).toBe("studio");
  });

  it("lists cover and coverInVideo in extras and round-trips --cover and --cover-in-video", async () => {
    for (const graphics of [false, true]) {
      const coverEntry = extrasFor(graphics).find((e) => e.value === "cover");
      expect(coverEntry?.hint).toBe("--cover");
      const overlayEntry = extrasFor(graphics).find((e) => e.value === "coverInVideo");
      expect(overlayEntry?.hint).toBe("--cover-in-video");
    }
    const argv = produceArgv(
      answers({
        extras: {
          cover: "./take.cover.jpg",
          coverInVideo: true,
        },
      }),
    );
    expect(argv).toEqual([
      "produce",
      "./take.mp4",
      "--cover",
      "./take.cover.jpg",
      "--cover-in-video",
    ]);
    const opts = await parse(argv);
    expect(opts.cover).toBe("./take.cover.jpg");
    expect(opts.coverInVideo).toBe(true);
  });

  it("rejects an argv containing a flag the CLI does not define", async () => {
    // Proves the harness would actually catch drift rather than silently
    // accepting anything — and that it fails as a test instead of exiting the
    // worker, which is what the missing exitOverride() used to do.
    await expect(parse(["produce", "./t.mp4", "--not-a-flag"])).rejects.toThrow(/unknown option/);
  });

  it("gemini model and low reasoning effort flags survive commander parse", async () => {
    const opts = await parse(
      produceArgv(
        answers({
          graphics: true,
          extras: {
            llm: "gemini",
            llmModel: "gemini-4-hydrogen",
            llmEffort: "low",
          },
        }),
      ),
    );
    expect(opts.llm).toBe("gemini");
    expect(opts.llmModel).toBe("gemini-4-hydrogen");
    expect(opts.llmEffort).toBe("low");
  });

  it("lists colorGrade, groq, whisperTranslate, dictionary, and zoomOff with categories", () => {
    const entries = extrasFor(true);
    for (const key of [
      "colorGrade",
      "groq",
      "whisperTranslate",
      "dictionary",
      "zoomOff",
    ] as const) {
      const entry = entries.find((e) => e.value === key);
      expect(entry).toBeDefined();
      expect(entry?.category).toBeTruthy();
    }
    const grades = colorGradeChoices([
      { id: "kodak2383", title: "Kodak 2383", path: "/luts/kodak2383.cube" },
    ]);
    expect(grades.some((g) => g.value === "talking-head")).toBe(true);
    expect(grades.some((g) => g.value === "kodak2383.cube" && g.label === "Kodak 2383")).toBe(true);
  });

  it("wizard state picks portrait-friendly defaults and clears screenTaste when graphics is off", () => {
    const portrait = createInitialWizardState({
      initialResolution: "1080",
      sourceIsLandscape: false,
    });
    expect([...portrait.selectedExtras]).toEqual([]);

    const landscape = createInitialWizardState({
      initialResolution: "auto",
      sourceIsLandscape: true,
    });
    expect(landscape.resolution).toBe("auto");
    expect([...landscape.selectedExtras]).toEqual(["sourceFit", "jumpCutsOff"]);

    const withGraphicsExtras = {
      ...portrait,
      step: "graphics" as const,
      cursor: 0, // "no"
      graphics: true,
      selectedExtras: new Set(["graphicsClip", "sfx", "screenTaste", "colorGrade"]),
    };
    const afterOff = wizardReducer(withGraphicsExtras, { kind: "confirm" });
    expect(afterOff.graphics).toBe(false);
    expect([...afterOff.selectedExtras]).toEqual(["colorGrade"]);
    expect(RESOLUTION_OPTIONS.map((o) => o.value)).toEqual(["1080", "auto", "2160", "1440", "720"]);
  });

  it("main menu routes analyze to interactive wizard, publish directly, and audio workflow offers sync", () => {
    expect(menuArgv("produce")).toBeNull();
    expect(menuArgv("combine")).toBeNull();
    expect(menuArgv("analyze")).toBeNull();
    expect(menuArgv("publish")).toEqual(["publish"]);
    expect(menuArgv("edit")).toEqual(["edit"]);
    expect(audioWorkflowOptions(true).map((o) => o.value)).toEqual(["extract", "already", "sync"]);
  });
});

describe("coding-CLI agent and codex-cli roundtrip", () => {
  it("parses --agent, --llm codex-cli, and --llm-effort xhigh through the real program", async () => {
    const opts = await parse(
      produceArgv(
        answers({
          graphics: true,
          intent: "system design",
          extras: {
            agent: "codex",
            llm: "codex-cli",
            llmModel: "gpt-6.2-sol",
            llmEffort: "xhigh",
          },
        }),
      ),
    );
    expect(opts.agent).toBe("codex");
    expect(opts.llm).toBe("codex-cli");
    expect(opts.llmModel).toBe("gpt-6.2-sol");
    expect(opts.llmEffort).toBe("xhigh");
  });
});
