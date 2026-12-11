import { afterEach, describe, expect, it } from "vitest";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { FeedbackRevisionPlanSchema, addFeedbackComment, loadFeedbackFile } from "@ossclip/core";
import { applyOpenFeedback } from "../src/edit-feedback-apply";
import {
  SHARED_RECENTS,
  fixtureWorkdir,
  recordCommand,
  startTestEditServer as startEditServer,
} from "./edit-test-helpers";

let close: (() => void) | undefined;
afterEach(() => close?.());

describe("edit server feedback apply loop", () => {
  it("applies open browser feedback via POST /api/feedback/apply using command.json --llm pin and returns updatedDoc", async () => {
    const dir = await fixtureWorkdir();
    await recordCommand(dir, "console.log('mock')", ["produce", "clip.mp4", "--llm", "mock"]);
    await writeFile(
      join(dir, "render-props.json"),
      JSON.stringify({
        captionTheme: "default",
        spans: [{ srcIn: 0, srcOut: 10, outIn: 0, outOut: 10 }],
        sceneCues: [
          {
            id: "scene-0",
            kind: "graphic",
            component: "TitleCard",
            startSec: 1,
            endSec: 4,
            layout: "pip-bubble",
            props: { title: "Hello" },
          },
        ],
      }),
    );

    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;

    const createRes = await fetch(`${server.url}/api/feedback`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chunkId: "chunk-0000",
        timestampSec: 2,
        endTimestampSec: 4,
        frame: 60,
        box: { x: 0.2, y: 0.2, w: 0.4, h: 0.3 },
        note: "blur this secret box",
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { comment: { id: string } };

    const applyRes = await fetch(`${server.url}/api/feedback/apply`, { method: "POST" });
    expect(applyRes.status).toBe(200);
    const body = (await applyRes.json()) as {
      ok: boolean;
      appliedCount: number;
      resolvedIds: string[];
      summary: string;
      provider: string;
      updatedDoc?: Record<string, unknown>;
    };
    expect(body.ok).toBe(true);
    expect(body.provider).toBe("mock");
    expect(body.summary.length).toBeGreaterThan(0);
    expect(body.updatedDoc).toBeDefined();

    const listRes = await fetch(`${server.url}/api/feedback?status=open`);
    expect(listRes.status).toBe(200);
    const openList = (await listRes.json()) as { comments: unknown[] };
    expect(openList.comments).toHaveLength(0);

    const overridesOnDisk = JSON.parse(await readFile(join(dir, "overrides.json"), "utf8")) as Record<string, unknown>;
    expect(overridesOnDisk).toBeDefined();
    expect(created.comment.id).toMatch(/^fb_/);
  });
  it("keeps open feedback open and records aiNote when AI reports unresolvedNotes", async () => {
    const dir = await fixtureWorkdir();
    await writeFile(
      join(dir, "render-props.json"),
      JSON.stringify({
        captionTheme: "default",
        spans: [{ srcIn: 0, srcOut: 10, outIn: 0, outOut: 10 }],
        sceneCues: [],
      }),
    );
    const created = await addFeedbackComment(dir, {
      chunkId: "chunk-0000",
      timestampSec: 1,
      frame: 30,
      box: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
      note: "change icon to missing convex asset",
    });

    const mockUnresolvedProvider = {
      name: "mock-unresolved",
      complete: async () =>
        FeedbackRevisionPlanSchema.parse({
          summary: "Cannot resolve missing logo asset.",
          resolvedIds: [],
          unresolvedNotes: [
            { id: created.id, reason: "Missing Convex logo asset in library." },
          ],
        }),
    };

    const result = await applyOpenFeedback(dir, { provider: mockUnresolvedProvider as never });
    expect(result.appliedCount).toBe(0);
    expect(result.resolvedIds).toEqual([]);
    expect(result.unresolvedNotes).toEqual([
      { id: created.id, reason: "Missing Convex logo asset in library." },
    ]);

    const saved = await loadFeedbackFile(dir);
    expect(saved.comments).toHaveLength(1);
    expect(saved.comments[0]?.status).toBe("open");
    expect(saved.comments[0]?.aiNote).toBe("Missing Convex logo asset in library.");
  });

});
