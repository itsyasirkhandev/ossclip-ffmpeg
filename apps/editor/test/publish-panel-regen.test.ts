// @vitest-environment jsdom
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { PANEL_YOUTUBE_PRIVACIES, type PublishInfo } from "../src/publishPanelUtils";
import {
  READY_PUBLISH_INFO,
  stubPublishGet,
  usePublishPanelHarness,
} from "./publishPanelTestHarness";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("PublishPanel — regenerate, generate, and YouTube privacy", () => {
  const { getContainer, mount } = usePublishPanelHarness();

  it("regenerate POSTs the CURRENT text + instruction, and the result fans out to every group id", async () => {
    // The box's live text — the user's manual edit included — is what the
    // server (and so the model) must see, not the server's original preview.
    const bodies: Array<{ network: string; instruction: string; currentCaption: string }> = [];
    global.fetch = vi.fn(async (url: unknown, init?: { method?: string; body?: string }) => {
      if (String(url).endsWith("/api/publish/regenerate")) {
        bodies.push(JSON.parse(init?.body ?? "{}"));
        return {
          ok: true,
          json: async () => ({
            ok: true,
            caption: "rewritten caption",
            usage: "▸ llm: 1 calls · 1,000 in / 100 out tokens",
            notes: ['⚠ grounding: "revenue" — not in the take'],
          }),
        };
      }
      return { ok: true, json: async () => READY_PUBLISH_INFO };
    }) as unknown as typeof fetch;
    await mount();
    await act(async () => {
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-chip-a"]')!.click();
    });
    // Edit the caption by hand first — the POST must carry this text.
    const area = getContainer().querySelector<HTMLTextAreaElement>(
      '[data-testid="publish-caption-linkedin"]',
    )!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )!.set!;
      setter.call(area, "hand-edited caption");
      area.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const instruction = getContainer().querySelector<HTMLInputElement>(
      '[data-testid="publish-regen-instruction-linkedin"]',
    )!;
    // Empty instruction: the button stays disabled — nothing to apply.
    const button = getContainer().querySelector<HTMLButtonElement>(
      '[data-testid="publish-regen-linkedin"]',
    )!;
    expect(button.disabled).toBe(true);
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(instruction, "the 50 teams figure was an example");
      instruction.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      getContainer()
        .querySelector<HTMLButtonElement>('[data-testid="publish-regen-linkedin"]')!
        .click();
    });
    expect(bodies).toEqual([
      {
        network: "linkedin",
        instruction: "the 50 teams figure was an example",
        currentCaption: "hand-edited caption",
      },
    ]);
    // The rewrite landed in the box, and via the fan-out both LinkedIn ids
    // now carry it — proven by the box after picking the page chip too.
    expect(
      getContainer().querySelector<HTMLTextAreaElement>('[data-testid="publish-caption-linkedin"]')
        ?.value,
    ).toBe("rewritten caption");
    // Usage under the box; the grounding advisory is behind its count toggle
    // (the ~45-line flood, 2026-08-29) — collapsed by default, expandable.
    expect(
      getContainer().querySelector('[data-testid="publish-regen-usage-linkedin"]')?.textContent,
    ).toContain("▸ llm: 1 calls");
    expect(getContainer().querySelector('[data-testid="publish-regen-note-linkedin"]')).toBeNull();
    const toggle = getContainer().querySelector<HTMLButtonElement>(
      '[data-testid="publish-regen-notes-toggle-linkedin"]',
    )!;
    expect(toggle.textContent).toContain("1 word not in the take");
    await act(async () => {
      toggle.click();
    });
    expect(
      getContainer().querySelector('[data-testid="publish-regen-note-linkedin"]')?.textContent,
    ).toContain('"revenue"');
  });

  it("a regenerate failure rides verbatim into the panel and the caption is untouched", async () => {
    global.fetch = vi.fn(async (url: unknown) => {
      if (String(url).endsWith("/api/publish/regenerate")) {
        return { ok: true, json: async () => ({ ok: false, error: "quota exceeded" }) };
      }
      return { ok: true, json: async () => READY_PUBLISH_INFO };
    }) as unknown as typeof fetch;
    await mount();
    await act(async () => {
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-chip-a"]')!.click();
    });
    const instruction = getContainer().querySelector<HTMLInputElement>(
      '[data-testid="publish-regen-instruction-linkedin"]',
    )!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(instruction, "shorter");
      instruction.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      getContainer()
        .querySelector<HTMLButtonElement>('[data-testid="publish-regen-linkedin"]')!
        .click();
    });
    expect(
      getContainer().querySelector('[data-testid="publish-regen-error-linkedin"]')?.textContent,
    ).toBe("quota exceeded");
    expect(
      getContainer().querySelector<HTMLTextAreaElement>('[data-testid="publish-caption-linkedin"]')
        ?.value,
    ).toBe("authored linkedin post");
  });

  // The batch tests share this: type into an input the way React sees it.
  const setInput = async (el: HTMLInputElement, value: string): Promise<void> => {
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };

  // The batch loop awaits each POST; click returns before it finishes, so
  // the assertions need the timers flushed a few rounds.
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 10; i++) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });
    }
  };

  it("batch regenerate hits only the selected networks, one POST at a time", async () => {
    // start/end pairs prove SEQUENTIAL: the server's regenerate is global
    // single-flight and 409s a concurrent call, so interleaved starts would
    // be the real-world failure.
    const events: string[] = [];
    global.fetch = vi.fn(async (url: unknown, init?: { method?: string; body?: string }) => {
      if (String(url).endsWith("/api/publish/regenerate")) {
        const body = JSON.parse(init?.body ?? "{}") as { network: string };
        events.push(`start:${body.network}`);
        await new Promise((r) => setTimeout(r, 0));
        events.push(`end:${body.network}`);
        return {
          ok: true,
          json: async () => ({ ok: true, caption: `new ${body.network}`, usage: "u", notes: [] }),
        };
      }
      return { ok: true, json: async () => READY_PUBLISH_INFO };
    }) as unknown as typeof fetch;
    await mount();
    await act(async () => {
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-chip-a"]')!.click();
    });
    await act(async () => {
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-chip-b"]')!.click();
    });
    const all = getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-regen-all"]')!;
    // Empty shared instruction: nothing to apply, so the button is disabled.
    expect(all.disabled).toBe(true);
    await setInput(
      getContainer().querySelector<HTMLInputElement>('[data-testid="publish-regen-all-instruction"]')!,
      "shorter everywhere",
    );
    await act(async () => {
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-regen-all"]')!.click();
    });
    await flush();
    expect(events).toEqual(["start:linkedin", "end:linkedin", "start:x", "end:x"]);
    // Each result fanned into its own group's box.
    expect(
      getContainer().querySelector<HTMLTextAreaElement>('[data-testid="publish-caption-linkedin"]')
        ?.value,
    ).toBe("new linkedin");
    expect(
      getContainer().querySelector<HTMLTextAreaElement>('[data-testid="publish-caption-x"]')?.value,
    ).toBe("new x");
  });

  it("batch skips networks with nothing selected", async () => {
    const networks: string[] = [];
    global.fetch = vi.fn(async (url: unknown, init?: { method?: string; body?: string }) => {
      if (String(url).endsWith("/api/publish/regenerate")) {
        networks.push((JSON.parse(init?.body ?? "{}") as { network: string }).network);
        return { ok: true, json: async () => ({ ok: true, caption: "new", usage: "u", notes: [] }) };
      }
      return { ok: true, json: async () => READY_PUBLISH_INFO };
    }) as unknown as typeof fetch;
    await mount();
    // Only x picked — linkedin's group has no selected channel, no box, and
    // must cost no LLM call.
    await act(async () => {
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-chip-b"]')!.click();
    });
    await setInput(
      getContainer().querySelector<HTMLInputElement>('[data-testid="publish-regen-all-instruction"]')!,
      "shorter",
    );
    await act(async () => {
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-regen-all"]')!.click();
    });
    await flush();
    expect(networks).toEqual(["x"]);
  });

  it("a non-empty per-network instruction wins over the shared one during a batch", async () => {
    // A network-specific correction ("drop the emoji on LinkedIn") shouldn't
    // be flattened by the batch's blanket instruction.
    const bodies: Array<{ network: string; instruction: string }> = [];
    global.fetch = vi.fn(async (url: unknown, init?: { method?: string; body?: string }) => {
      if (String(url).endsWith("/api/publish/regenerate")) {
        bodies.push(JSON.parse(init?.body ?? "{}"));
        return { ok: true, json: async () => ({ ok: true, caption: "new", usage: "u", notes: [] }) };
      }
      return { ok: true, json: async () => READY_PUBLISH_INFO };
    }) as unknown as typeof fetch;
    await mount();
    await act(async () => {
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-chip-a"]')!.click();
    });
    await act(async () => {
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-chip-b"]')!.click();
    });
    await setInput(
      getContainer().querySelector<HTMLInputElement>(
        '[data-testid="publish-regen-instruction-linkedin"]',
      )!,
      "no emoji here",
    );
    await setInput(
      getContainer().querySelector<HTMLInputElement>('[data-testid="publish-regen-all-instruction"]')!,
      "shorter everywhere",
    );
    await act(async () => {
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-regen-all"]')!.click();
    });
    await flush();
    expect(bodies.map((b) => [b.network, b.instruction])).toEqual([
      ["linkedin", "no emoji here"],
      ["x", "shorter everywhere"],
    ]);
  });

  it("one failed network shows its error and the batch continues to the rest", async () => {
    global.fetch = vi.fn(async (url: unknown, init?: { method?: string; body?: string }) => {
      if (String(url).endsWith("/api/publish/regenerate")) {
        const body = JSON.parse(init?.body ?? "{}") as { network: string };
        if (body.network === "linkedin") {
          return { ok: true, json: async () => ({ ok: false, error: "quota exceeded" }) };
        }
        return { ok: true, json: async () => ({ ok: true, caption: "new x", usage: "u", notes: [] }) };
      }
      return { ok: true, json: async () => READY_PUBLISH_INFO };
    }) as unknown as typeof fetch;
    await mount();
    await act(async () => {
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-chip-a"]')!.click();
    });
    await act(async () => {
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-chip-b"]')!.click();
    });
    await setInput(
      getContainer().querySelector<HTMLInputElement>('[data-testid="publish-regen-all-instruction"]')!,
      "shorter",
    );
    await act(async () => {
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-regen-all"]')!.click();
    });
    await flush();
    // The failure is VISIBLE (never collapsed — it's actionable) and the
    // failed network's caption is untouched…
    expect(
      getContainer().querySelector('[data-testid="publish-regen-error-linkedin"]')?.textContent,
    ).toBe("quota exceeded");
    expect(
      getContainer().querySelector<HTMLTextAreaElement>('[data-testid="publish-caption-linkedin"]')
        ?.value,
    ).toBe("authored linkedin post");
    // …while the network after it still got its rewrite.
    expect(
      getContainer().querySelector<HTMLTextAreaElement>('[data-testid="publish-caption-x"]')?.value,
    ).toBe("new x");
  });

  it("no pack: Generate captions POSTs the endpoint, and success refetches so the controls appear", async () => {
    // The dead-end this button opens (2026-08-29): a render produced without
    // --youtube has no pack, and the modal's only advice was a re-produce.
    let generateCalls = 0;
    global.fetch = vi.fn(async (url: unknown, init?: { method?: string }) => {
      if (String(url).endsWith("/api/youtube/generate") && init?.method === "POST") {
        generateCalls++;
        return {
          ok: true,
          json: async () => ({ ok: true, usage: "▸ llm: 1 calls · 1,000 in / 100 out tokens" }),
        };
      }
      // The refetch after a successful generate finds the pack in place.
      return { ok: true, json: async () => (generateCalls > 0 ? READY_PUBLISH_INFO : { ...READY_PUBLISH_INFO, packAvailable: false }) };
    }) as unknown as typeof fetch;
    await mount();
    // The explanation stays, the button rides with it; no send controls yet.
    expect(getContainer().querySelector('[data-testid="publish-no-pack"]')).not.toBeNull();
    expect(getContainer().querySelector('[data-testid="publish-send"]')).toBeNull();
    await act(async () => {
      getContainer()
        .querySelector<HTMLButtonElement>('[data-testid="publish-generate-pack"]')!
        .click();
    });
    expect(generateCalls).toBe(1);
    // The refetch replaced the dead-end with the real controls…
    expect(getContainer().querySelector('[data-testid="publish-no-pack"]')).toBeNull();
    expect(getContainer().querySelector('[data-testid="publish-chip-a"]')).not.toBeNull();
    // …and the generation's spend line survives the state swap.
    expect(
      getContainer().querySelector('[data-testid="publish-generate-usage"]')?.textContent,
    ).toContain("▸ llm: 1 calls");
  });

  it("while the generate runs, the button says one LLM call is in flight", async () => {
    let resolveGen: (v: unknown) => void = () => {};
    global.fetch = vi.fn(async (url: unknown, init?: { method?: string }) => {
      if (String(url).endsWith("/api/youtube/generate") && init?.method === "POST") {
        await new Promise((r) => (resolveGen = r));
        return { ok: true, json: async () => ({ ok: true, usage: "u" }) };
      }
      return { ok: true, json: async () => ({ ...READY_PUBLISH_INFO, packAvailable: false }) };
    }) as unknown as typeof fetch;
    await mount();
    await act(async () => {
      getContainer()
        .querySelector<HTMLButtonElement>('[data-testid="publish-generate-pack"]')!
        .click();
    });
    const button = getContainer().querySelector<HTMLButtonElement>(
      '[data-testid="publish-generate-pack"]',
    );
    expect(button?.textContent).toBe("Generating captions… (one LLM call)");
    expect(button?.disabled).toBe(true);
    await act(async () => {
      resolveGen(undefined);
    });
  });

  it("a generate failure rides verbatim and the dead-end state stays put", async () => {
    global.fetch = vi.fn(async (url: unknown, init?: { method?: string }) => {
      if (String(url).endsWith("/api/youtube/generate") && init?.method === "POST") {
        return { ok: true, json: async () => ({ ok: false, error: "quota exceeded" }) };
      }
      return { ok: true, json: async () => ({ ...READY_PUBLISH_INFO, packAvailable: false }) };
    }) as unknown as typeof fetch;
    await mount();
    await act(async () => {
      getContainer()
        .querySelector<HTMLButtonElement>('[data-testid="publish-generate-pack"]')!
        .click();
    });
    expect(
      getContainer().querySelector('[data-testid="publish-generate-error"]')?.textContent,
    ).toBe("quota exceeded");
    expect(getContainer().querySelector('[data-testid="publish-no-pack"]')).not.toBeNull();
  });

  // The YouTube privacy selector (2026-08-29): every panel publish took
  // postiz.ts's private default with no way to override it, and the user
  // found two videos they believed were published sitting private.
  const withYoutube: PublishInfo = {
    ...READY_PUBLISH_INFO,
    integrations: [
      { id: "a", provider: "linkedin", name: "Ahsan", caption: "authored linkedin post" },
      { id: "y", provider: "youtube", name: "Code with Ahsan", caption: "yt caption" },
    ],
  };

  const setSelect = async (el: HTMLSelectElement, value: string): Promise<void> => {
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!;
      setter.call(el, value);
      el.dispatchEvent(new Event("change", { bubbles: true }));
    });
  };

  it("the privacy selector belongs to the YouTube group only, and starts private", async () => {
    stubPublishGet(withYoutube);
    await mount();
    // A picked NON-YouTube group opens its caption box without one — privacy
    // is a YouTube-only concept, not a shared publish setting.
    await act(async () => {
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-chip-a"]')!.click();
    });
    expect(getContainer().querySelector('[data-testid="publish-youtube-privacy"]')).toBeNull();
    await act(async () => {
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-chip-y"]')!.click();
    });
    const select = getContainer().querySelector<HTMLSelectElement>(
      '[data-testid="publish-youtube-privacy"]',
    );
    expect(select?.value).toBe("private");
    // No warning under the safe default, and nothing offered beyond the
    // three statuses the server accepts.
    expect(getContainer().querySelector('[data-testid="publish-youtube-privacy-note"]')).toBeNull();
    expect([...select!.options].map((o) => o.value)).toEqual([...PANEL_YOUTUBE_PRIVACIES]);
  });

  it("choosing public warns what it means and rides into the publish POST", async () => {
    const receipt = {
      backend: "postiz",
      postIds: ["p1"],
      publishedAt: "2026-08-29T12:00:00.000Z",
      when: { kind: "now" as const },
      targets: [{ id: "y", provider: "youtube", name: "Code with Ahsan" }],
    };
    const bodies: Array<Record<string, unknown>> = [];
    global.fetch = vi.fn(async (_url: unknown, init?: { method?: string; body?: string }) => {
      if (init?.method === "POST") {
        bodies.push(JSON.parse(init.body ?? "{}"));
        return { ok: true, json: async () => ({ ok: true, receipt }) };
      }
      return { ok: true, json: async () => withYoutube };
    }) as unknown as typeof fetch;
    await mount();
    await act(async () => {
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-chip-y"]')!.click();
    });
    await setSelect(
      getContainer().querySelector<HTMLSelectElement>('[data-testid="publish-youtube-privacy"]')!,
      "public",
    );
    // The safe-default doctrine surfaced: public is offered, never silently.
    expect(
      getContainer().querySelector('[data-testid="publish-youtube-privacy-note"]')?.textContent,
    ).toContain("subscribers' feeds");
    await act(async () => {
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-send"]')!.click();
    });
    expect(bodies[0]!.youtubePrivacy).toBe("public");
  });

  it("no YouTube channel picked: the field stays off the request entirely", async () => {
    // Absent means the server's own private default (postiz.ts) — a privacy
    // setting for a LinkedIn-only publish would be noise.
    const bodies: Array<Record<string, unknown>> = [];
    global.fetch = vi.fn(async (_url: unknown, init?: { method?: string; body?: string }) => {
      if (init?.method === "POST") {
        bodies.push(JSON.parse(init.body ?? "{}"));
        return { ok: true, json: async () => ({ ok: true, receipt: null }) };
      }
      return { ok: true, json: async () => withYoutube };
    }) as unknown as typeof fetch;
    await mount();
    await act(async () => {
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-chip-a"]')!.click();
    });
    await act(async () => {
      getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-send"]')!.click();
    });
    expect(bodies[0]!.youtubePrivacy).toBeUndefined();
  });

  it("an existing receipt shows the alREADY_PUBLISH_INFO-published note and labels the button Publish again (force)", async () => {
    const receipt = {
      backend: "postiz",
      postIds: [],
      publishedAt: "2026-08-25T10:00:00.000Z",
      when: { kind: "now" as const },
      targets: [{ id: "a", provider: "linkedin", name: "Ahsan" }],
    };
    const bodies: unknown[] = [];
    global.fetch = vi.fn(async (_url: unknown, init?: { method?: string; body?: string }) => {
      if (init?.method === "POST") {
        bodies.push(JSON.parse(init.body ?? "{}"));
        return { ok: true, json: async () => ({ ok: true, receipt }) };
      }
      return { ok: true, json: async () => ({ ...READY_PUBLISH_INFO, receipt }) };
    }) as unknown as typeof fetch;
    await mount();
    expect(
      getContainer().querySelector('[data-testid="publish-receipt-note"]')?.textContent,
    ).toContain("2026-08-25T10:00:00.000Z");
    await act(async () => {
      getContainer().querySelector<HTMLInputElement>('[data-testid="publish-chip-a"]')!.click();
    });
    const send = getContainer().querySelector<HTMLButtonElement>('[data-testid="publish-send"]');
    expect(send?.textContent).toBe("Publish again");
    await act(async () => {
      send!.click();
    });
    expect((bodies[0] as Record<string, unknown>).force).toBe(true);
  });
});
