// @vitest-environment jsdom
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  NOT_CONFIGURED_MESSAGE,
  PANEL_YOUTUBE_PRIVACIES,
  SCHEDULE_PRESETS,
  formatMinSec,
  overCapNote,
  panelCaptionCap,
  publishBusyLabel,
  regenNotesSummary,
  scheduleIso,
  toLocalInputValue,
  youtubePrivacyNote,
} from "../src/publishPanelUtils";
import {
  READY_PUBLISH_INFO,
  stubPublishGet,
  usePublishPanelHarness,
} from "./publishPanelTestHarness";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("scheduleIso", () => {
  it("empty means publish-now (null), garbage is null, a real time normalizes to ISO", () => {
    expect(scheduleIso("")).toBeNull();
    expect(scheduleIso("   ")).toBeNull();
    expect(scheduleIso("whenever")).toBeNull();
    expect(scheduleIso("2026-09-01T08:00")).toBe(new Date("2026-09-01T08:00").toISOString());
  });
});

describe("formatMinSec / overCapNote", () => {
  it("formats seconds as M:SS", () => {
    expect(formatMinSec(320)).toBe("5:20");
    expect(formatMinSec(300)).toBe("5:00");
  });

  it("annotates only a KNOWN duration strictly over a KNOWN cap", () => {
    expect(overCapNote(320, 300)).toBe("video 5:20 > 5:00 cap");
    // At the cap is what the cap permits.
    expect(overCapNote(300, 300)).toBeNull();
    // Unknown duration or an uncapped platform must not gray out a channel
    // on a guess — the server still refuses over-cap picks on POST.
    expect(overCapNote(null, 300)).toBeNull();
    expect(overCapNote(undefined, 300)).toBeNull();
    expect(overCapNote(320, null)).toBeNull();
    expect(overCapNote(320, undefined)).toBeNull();
  });
});

describe("publishBusyLabel", () => {
  it("live percent + ETA while encoding, phase-only while uploading", () => {
    expect(publishBusyLabel({ phase: "encoding", pct: 42, etaSec: 110, speed: 1.6 })).toBe(
      "Encoding 42% · ~1:50 left",
    );
    // No upload ETA to measure server-side — the phase alone is the signal.
    expect(publishBusyLabel({ phase: "uploading", pct: null, etaSec: null, speed: null })).toBe(
      "Uploading…",
    );
  });

  it("names the encoding file when the server says which one — a size-capped publish runs two encodes", () => {
    expect(
      publishBusyLabel({
        phase: "encoding",
        pct: 42,
        etaSec: 110,
        speed: 1.6,
        file: "delivery-1920x1080@2106k.mp4",
      }),
    ).toBe("Encoding delivery-1920x1080@2106k.mp4 42% · ~1:50 left");
    // An older server (or a pre-onStart poll) omits the field — no name.
    expect(publishBusyLabel({ phase: "encoding", pct: 42, etaSec: null, speed: null, file: null })).toBe(
      "Encoding 42%",
    );
  });

  it("degrades instead of printing garbage: missing pieces drop off, null falls back", () => {
    // ffmpeg's warm-up block has no ETA yet.
    expect(publishBusyLabel({ phase: "encoding", pct: 42, etaSec: null, speed: null })).toBe(
      "Encoding 42%",
    );
    expect(publishBusyLabel({ phase: "encoding", pct: null, etaSec: null, speed: null })).toBe(
      "Encoding …",
    );
    // Null = the server reports nothing (cache hit, skip-plan, or the poll
    // hasn't answered yet) — the old static line, never a lie of 0%.
    expect(publishBusyLabel(null)).toBe("Encoding & publishing…");
  });
});

describe("youtubePrivacyNote", () => {
  it("warns only for public — the status that reaches an audience the moment it lands", () => {
    expect(youtubePrivacyNote("public")).toContain("subscribers' feeds");
    // The safe default and the quiet middle need no warning.
    expect(youtubePrivacyNote("private")).toBeNull();
    expect(youtubePrivacyNote("unlisted")).toBeNull();
  });

  it("offers exactly the CLI's statuses, private first", () => {
    // Drift from the CLI's YOUTUBE_PRIVACIES costs a server 400, never a
    // wrong privacy — but the list is meant to be the same one.
    expect([...PANEL_YOUTUBE_PRIVACIES]).toEqual(["private", "unlisted", "public"]);
  });
});

describe("panelCaptionCap", () => {
  it("mirrors core's caps — x 280, unknown falls back to 1500", () => {
    expect(panelCaptionCap("x")).toBe(280);
    expect(panelCaptionCap("mastodon")).toBe(1500);
  });
});

describe("regenNotesSummary", () => {
  it("counts the flood instead of showing it, with singular/plural", () => {
    // The 45-line grounding flood is the bug this line exists for.
    expect(regenNotesSummary(45)).toBe("⚠ 45 words not in the take");
    expect(regenNotesSummary(1)).toBe("⚠ 1 word not in the take");
  });
});

describe("schedule presets", () => {
  // The field is a native datetime-local, which reads as a text mask — the
  // presets and the click-to-open picker are what make it feel pickable
  // (2026-08-29). The VALUE must be local wall-clock text: an ISO string
  // would shift the user's slot by their UTC offset and the input would
  // reject it outright.
  it("formats local wall-clock, not UTC", () => {
    const d = new Date(2026, 7, 29, 18, 5);
    expect(toLocalInputValue(d)).toBe("2026-08-29T18:05");
  });

  it("tomorrow 9am is the next day at 09:00 local", () => {
    const preset = SCHEDULE_PRESETS.find((p) => p.label === "Tomorrow 9am")!;
    expect(preset.at(new Date(2026, 7, 29, 23, 40))).toBe("2026-08-30T09:00");
  });

  it("in an hour rolls the date over midnight", () => {
    const preset = SCHEDULE_PRESETS.find((p) => p.label === "In an hour")!;
    expect(preset.at(new Date(2026, 7, 29, 23, 30))).toBe("2026-08-30T00:30");
  });

  it("every preset parses back through scheduleIso", () => {
    for (const preset of SCHEDULE_PRESETS) {
      expect(scheduleIso(preset.at(new Date(2026, 7, 29, 12, 0)))).not.toBeNull();
    }
  });
});

describe("PublishPanel", () => {
  const { getContainer, mount } = usePublishPanelHarness();

  it("unconfigured: the hint renders instead of controls", async () => {
    stubPublishGet({ configured: false, reason: "missing postizUrl" });
    await mount();
    expect(getContainer().querySelector('[data-testid="publish-unconfigured"]')?.textContent).toBe(
      NOT_CONFIGURED_MESSAGE,
    );
    expect(getContainer().querySelector('[data-testid="publish-send"]')).toBeNull();
  });

  it("unreachable Postiz renders the labeled hint, not a crash", async () => {
    stubPublishGet({ configured: true, reachable: false, reason: "ECONNREFUSED" });
    await mount();
    expect(getContainer().querySelector('[data-testid="publish-unreachable"]')?.textContent).toContain(
      "ECONNREFUSED",
    );
  });

  it("checking an account reveals its caption prefilled with the server's preview, with a live count", async () => {
    stubPublishGet(READY_PUBLISH_INFO);
    await mount();
    // Nothing selected: the send button is disabled and no caption shows.
    const send = getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-send"]');
    expect(send?.disabled).toBe(true);
    expect(getContainer().querySelector('[data-testid="publish-caption-linkedin"]')).toBeNull();
    const check = getContainer().querySelector<HTMLInputElement>('[data-testid="publish-chip-a"]');
    await act(async () => {
      check!.click();
    });
    const area = getContainer().querySelector<HTMLTextAreaElement>('[data-testid="publish-caption-linkedin"]');
    expect(area?.value).toBe("authored linkedin post");
    expect(getContainer().querySelector('[data-testid="publish-count-linkedin"]')?.textContent).toBe(
      // One chip picked, so no fan-out suffix — the count names the CHANNELS
      // this caption will actually post to, not the group's size.
      `${"authored linkedin post".length} / 1500`,
    );
    expect(
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-send"]')?.disabled,
    ).toBe(false);
  });

  it("picking two channels in one group posts to both, with one shared caption", async () => {
    // The correction to the first grouping pass (2026-08-29): the CAPTION is
    // per network, the SELECTION is per channel. Picking two of four LinkedIn
    // channels must post to exactly those two, both carrying the one caption.
    const receipt = {
      backend: "postiz",
      postIds: ["p1"],
      publishedAt: "2026-08-26T12:00:00.000Z",
      when: { kind: "now" as const },
      targets: [{ id: "a", provider: "linkedin", name: "Ahsan" }],
    };
    const bodies: Array<{ integrationIds: string[]; captions: Record<string, string> }> = [];
    global.fetch = vi.fn(async (_url: unknown, init?: { method?: string; body?: string }) => {
      if (init?.method === "POST") {
        bodies.push(JSON.parse(init.body ?? "{}"));
        return { ok: true, json: async () => ({ ok: true, receipt }) };
      }
      return { ok: true, json: async () => READY_PUBLISH_INFO };
    }) as unknown as typeof fetch;
    await mount();
    await act(async () => {
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-chip-a"]')!.click();
    });
    await act(async () => {
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-chip-p"]')!.click();
    });
    await act(async () => {
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-send"]')!.click();
    });
    expect(bodies).toHaveLength(1);
    expect([...bodies[0]!.integrationIds].sort()).toEqual(["a", "p"]);
    // One box, so both ids carry the same text.
    expect(bodies[0]!.captions.a).toBe(bodies[0]!.captions.p);
  });

  it("publish POSTs the picked ids and captions, then shows the receipt", async () => {
    const receipt = {
      backend: "postiz",
      postIds: ["p1"],
      publishedAt: "2026-08-26T12:00:00.000Z",
      when: { kind: "now" as const },
      targets: [{ id: "a", provider: "linkedin", name: "Ahsan" }],
    };
    const bodies: unknown[] = [];
    global.fetch = vi.fn(async (_url: unknown, init?: { method?: string; body?: string }) => {
      if (init?.method === "POST") {
        bodies.push(JSON.parse(init.body ?? "{}"));
        return { ok: true, json: async () => ({ ok: true, receipt }) };
      }
      return { ok: true, json: async () => READY_PUBLISH_INFO };
    }) as unknown as typeof fetch;
    await mount();
    await act(async () => {
      getContainer().querySelector<HTMLInputElement>('[data-testid="publish-chip-a"]')!.click();
    });
    await act(async () => {
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-send"]')!.click();
    });
    expect(bodies[0]).toMatchObject({
      integrationIds: ["a"],
      captions: { a: "authored linkedin post" },
    });
    // Publish-now: no `at` rides along.
    expect((bodies[0] as Record<string, unknown>).at).toBeUndefined();
    expect(getContainer().querySelector('[data-testid="publish-done"]')?.textContent).toContain(
      "Published to 1 account(s)",
    );
  });

  it("an over-cap channel's chip is disabled and annotated with the cap", async () => {
    stubPublishGet({
      ...READY_PUBLISH_INFO,
      durationSec: 320,
      integrations: [
        { id: "a", provider: "linkedin", name: "Ahsan", caption: "authored linkedin post", durationCapSec: null },
        { id: "t", provider: "threads", name: "Ahsan", caption: "short", durationCapSec: 300 },
      ],
    });
    await mount();
    const threads = getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-chip-t"]');
    expect(threads?.disabled).toBe(true);
    expect(threads?.textContent).toContain("video 5:20 > 5:00 cap");
    // The uncapped channel stays pickable.
    expect(
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-chip-a"]')?.disabled,
    ).toBe(false);
  });

  it("while the POST runs, the button and a note say encoding is part of the wait", async () => {
    let resolvePost: (v: unknown) => void = () => {};
    global.fetch = vi.fn(async (_url: unknown, init?: { method?: string }) => {
      if (init?.method === "POST") {
        // Held open — the encode+upload is synchronous server-side, and this
        // pins what the panel shows during it.
        await new Promise((r) => (resolvePost = r));
        return { ok: true, json: async () => ({ ok: true, receipt: null }) };
      }
      return { ok: true, json: async () => READY_PUBLISH_INFO };
    }) as unknown as typeof fetch;
    await mount();
    await act(async () => {
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-chip-a"]')!.click();
    });
    await act(async () => {
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-send"]')!.click();
    });
    expect(
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-send"]')?.textContent,
    ).toBe("Encoding & publishing…");
    expect(
      getContainer().querySelector('[data-testid="publish-busy-note"]')?.textContent,
    ).toContain("Encoding the delivery file");
    await act(async () => {
      resolvePost(undefined);
    });
  });

  it("the progress poll's answer renders live on the button and the progress line", async () => {
    let resolvePost: (v: unknown) => void = () => {};
    global.fetch = vi.fn(async (url: unknown, init?: { method?: string }) => {
      if (init?.method === "POST") {
        // Held open — the poll runs WHILE this is in flight.
        await new Promise((r) => (resolvePost = r));
        return { ok: true, json: async () => ({ ok: true, receipt: null }) };
      }
      if (String(url).includes("/api/publish/progress")) {
        return {
          ok: true,
          json: async () => ({
            progress: { phase: "encoding", pct: 42, etaSec: 110, speed: 1.6 },
          }),
        };
      }
      return { ok: true, json: async () => READY_PUBLISH_INFO };
    }) as unknown as typeof fetch;
    await mount();
    await act(async () => {
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-chip-a"]')!.click();
    });
    await act(async () => {
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-send"]')!.click();
    });
    // The first tick fires immediately (no 1s blank stare), so the label is
    // live without advancing timers.
    expect(
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-send"]')?.textContent,
    ).toBe("Encoding 42% · ~1:50 left");
    expect(getContainer().querySelector('[data-testid="publish-progress"]')?.textContent).toBe(
      "Encoding 42% · ~1:50 left",
    );
    await act(async () => {
      resolvePost(undefined);
    });
  });

  it("a null progress answer falls back to the static busy label", async () => {
    // A cached delivery file (or delivery: master) never enters the encoding
    // phase — the server answers null and the old line must hold.
    let resolvePost: (v: unknown) => void = () => {};
    global.fetch = vi.fn(async (url: unknown, init?: { method?: string }) => {
      if (init?.method === "POST") {
        await new Promise((r) => (resolvePost = r));
        return { ok: true, json: async () => ({ ok: true, receipt: null }) };
      }
      if (String(url).includes("/api/publish/progress")) {
        return { ok: true, json: async () => ({ progress: null }) };
      }
      return { ok: true, json: async () => READY_PUBLISH_INFO };
    }) as unknown as typeof fetch;
    await mount();
    await act(async () => {
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-chip-a"]')!.click();
    });
    await act(async () => {
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-send"]')!.click();
    });
    expect(getContainer().querySelector('[data-testid="publish-progress"]')?.textContent).toBe(
      "Encoding & publishing…",
    );
    await act(async () => {
      resolvePost(undefined);
    });
  });

  it("a server error rides verbatim into the panel", async () => {
    global.fetch = vi.fn(async (_url: unknown, init?: { method?: string }) => {
      if (init?.method === "POST") {
        return { ok: false, status: 502, json: async () => ({ error: "Postiz POST /posts failed: 400" }) };
      }
      return { ok: true, json: async () => READY_PUBLISH_INFO };
    }) as unknown as typeof fetch;
    await mount();
    await act(async () => {
      getContainer().querySelector<HTMLInputElement>('[data-testid="publish-chip-a"]')!.click();
    });
    await act(async () => {
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-send"]')!.click();
    });
    expect(getContainer().querySelector('[data-testid="publish-error"]')?.textContent).toContain(
      "Postiz POST /posts failed: 400",
    );
  });

});
