import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { produce, type ProduceOptions } from "../src/produce";
import { REVIEWED_SCENES_BASENAME } from "../src/render-replay-args";

const hasFfmpeg = (() => {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    execFileSync("ffprobe", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const FIXTURES = new URL("../../../fixtures/", import.meta.url).pathname;

const TITLE = {
  id: "added-1",
  component: "TitleCard",
  props: { title: "Today's demo" },
  srcStart: 5.2727,
  srcEnd: 7.012,
};
const UNKNOWN = { id: "added-2", component: "Nope", props: {}, srcStart: 11.2811, srcEnd: 12.088 };

type Cue = {
  id: string;
  kind?: string;
  component?: string;
  layout: string;
  props?: Record<string, unknown>;
};
type Scene = {
  id: string;
  component: string;
  layout: string;
  anchor: { startWord: number; endWord: number };
};

describe.skipIf(!hasFfmpeg)("produce: editor-added graphics from overrides.json", () => {
  let dir: string;
  let libraryDir: string;
  let lines: string[];

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "ossclip-added-"));
    libraryDir = mkdtempSync(join(tmpdir(), "ossclip-empty-library-"));
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=320x240:rate=30:duration=18",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=18",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-c:a",
      "aac",
      "-shortest",
      "-y",
      join(dir, "take.mp4"),
    ]);
    copyFileSync(join(FIXTURES, "fixture.transcript.json"), join(dir, "transcript.json"));
  });
  afterAll(() => {
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
    rmSync(libraryDir, { recursive: true, force: true });
  });
  beforeEach(() => {
    lines = [];
    vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => {
      lines.push(a.map(String).join(" "));
    });
  });

  const run = (workdir: string, extra: Partial<ProduceOptions> = {}) =>
    produce(join(dir, "take.mp4"), {
      cleanup: "standard",
      libraryDir,
      render: false,
      mezzanine: false,
      youtube: false,
      transcript: join(dir, "transcript.json"),
      workdir,
      produce: true,
      provider: "mock",
      ...extra,
    });
  const workdirOf = (root: string): string =>
    existsSync(join(root, "production.json")) ? root : join(root, readdirSync(root)[0]!);
  const production = (work: string) =>
    JSON.parse(readFileSync(join(work, "production.json"), "utf8")) as { scenes?: Scene[] };
  const renderProps = (work: string) =>
    JSON.parse(readFileSync(join(work, "render-props.json"), "utf8")) as {
      sceneCues: Cue[];
      baseSceneCues: Cue[];
      addedSceneIssues?: { id: string; reason: string }[];
      graphicsHidden?: boolean;
    };
  const writeDoc = (work: string, doc: unknown) =>
    writeFileSync(join(work, "overrides.json"), JSON.stringify(doc));
  const addedIds = (list: readonly { id: string }[]) =>
    list.map((c) => c.id).filter((id) => id.startsWith("added-"));
  const replay = async (root: string, work: string) => {
    const reviewed = join(work, REVIEWED_SCENES_BASENAME);
    writeFileSync(reviewed, `${JSON.stringify(production(work).scenes ?? [], null, 2)}\n`);
    await run(root, { scenes: reviewed, produce: false });
  };

  it("an entry becomes a cue on a planner run and on the Render replay, once; gone from the doc, gone from the video", async () => {
    const root = join(dir, "wd-planner");
    await run(root);
    const work = workdirOf(root);
    expect("addedSceneIssues" in renderProps(work)).toBe(false);

    writeDoc(work, { addedScenes: [TITLE, UNKNOWN], graphicsHidden: true });
    lines = [];
    await run(root);
    let props = renderProps(work);
    expect(props.graphicsHidden).toBe(true);
    expect(addedIds(props.baseSceneCues)).toEqual(["added-1"]);
    expect(addedIds(props.sceneCues)).toEqual(["added-1"]);
    const cue = props.sceneCues.find((c) => c.id === "added-1")!;
    expect(cue.component).toBe("TitleCard");
    expect(cue.props?.title).toBe("Today's demo");
    expect(props.addedSceneIssues).toEqual([
      { id: "added-2", reason: "graphic type Nope no longer exists" },
    ]);
    expect(lines).toContain(
      "  ⚠ added graphic added-2 not shown: graphic type Nope no longer exists",
    );
    const planned = production(work).scenes!.filter((s) => s.id.startsWith("added-"));
    expect(planned).toEqual([
      expect.objectContaining({ id: "added-1", anchor: { startWord: 5, endWord: 8 } }),
    ]);
    expect(JSON.parse(readFileSync(join(work, "overrides.json"), "utf8")).addedScenes).toHaveLength(
      2,
    );

    await replay(root, work);
    props = renderProps(work);
    expect(addedIds(props.baseSceneCues)).toEqual(["added-1"]);
    expect(addedIds(production(work).scenes!)).toEqual(["added-1"]);

    const reviewedWithAdd = readFileSync(join(work, REVIEWED_SCENES_BASENAME), "utf8");
    expect(reviewedWithAdd).toContain('"added-1"');
    writeDoc(work, {});
    await run(root, { scenes: join(work, REVIEWED_SCENES_BASENAME), produce: false });
    props = renderProps(work);
    expect(addedIds(props.baseSceneCues)).toEqual([]);
    expect(addedIds(props.sceneCues)).toEqual([]);
    expect("addedSceneIssues" in props).toBe(false);
    expect(addedIds(production(work).scenes ?? [])).toEqual([]);
  }, 360_000);

  it("an entry whose every word is cut is reported with assembly's reason, and the run succeeds", async () => {
    const root = join(dir, "wd-cut");
    await run(root);
    const work = workdirOf(root);
    const span = { startSec: 11.2811, endSec: 12.5023 };
    writeDoc(work, {
      cuts: [{ startSec: 0, endSec: 0, src: span }],
      addedScenes: [
        {
          id: "added-1",
          component: "TitleCard",
          props: { title: "Raw take" },
          srcStart: span.startSec,
          srcEnd: span.endSec,
        },
      ],
    });
    lines = [];
    await run(root);
    const props = renderProps(work);
    expect(addedIds(props.sceneCues)).toEqual([]);
    expect(props.addedSceneIssues).toEqual([
      { id: "added-1", reason: "anchor words were entirely cut" },
    ]);
    expect(lines).toContain("  ⚠ added graphic added-1 not shown: anchor words were entirely cut");
  }, 240_000);

  it("16:9: the variety pass leaves the plan's layouts as they were and the added graphic's own", async () => {
    const root = join(dir, "wd-variety");
    await run(root, { aspect: "16:9" });
    const work = workdirOf(root);
    const layouts = () =>
      production(work)
        .scenes!.filter((s) => !s.id.startsWith("added-"))
        .map((s) => [s.id, s.layout]);
    const without = layouts();
    expect(without.length).toBeGreaterThan(0);

    writeDoc(work, {
      addedScenes: [
        {
          id: "added-1",
          component: "FlowDiagram",
          props: { nodes: ["raw", "clean"] },
          srcStart: 5.2727,
          srcEnd: 7.012,
        },
      ],
    });
    await run(root, { aspect: "16:9" });
    expect(layouts()).toEqual(without);
    expect(production(work).scenes!.find((s) => s.id === "added-1")!.layout).toBe("blurred-behind");
  }, 240_000);
});
