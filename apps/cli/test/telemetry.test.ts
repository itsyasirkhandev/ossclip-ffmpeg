import { describe, expect, it } from "vite-plus/test";
import {
  POSTHOG_PLACEHOLDER,
  Telemetry,
  TelemetryStateSchema,
  assertSafeProps,
  defaultTelemetryState,
  telemetryDisabled,
  telemetryOffReason,
  type TelemetryState,
} from "../src/telemetry";

/** A real-looking key so tests can exercise the enabled path — production
 *  builds carry the placeholder until a maintainer pastes the project key. */
const TEST_KEY = "phc_test_0000";

const ctx = {
  anonymousId: "anon-1",
  version: "0.0.0-test",
  platform: "darwin",
  arch: "arm64",
  nodeMajor: 22,
  ci: false,
  apiKey: TEST_KEY,
};

const state = (over: Partial<TelemetryState> = {}): TelemetryState => ({
  ...defaultTelemetryState(),
  ...over,
});

describe("telemetryDisabled precedence (FINDINGS §134)", () => {
  it("the placeholder key is a hard off, beating everything", () => {
    expect(telemetryDisabled({}, state(), POSTHOG_PLACEHOLDER)).toBe(true);
    expect(telemetryOffReason({}, state({ enabled: true }), POSTHOG_PLACEHOLDER)).toBe(
      "placeholder-key",
    );
    // Even an explicit opt-IN cannot turn a keyless build on.
    expect(
      telemetryDisabled({ OSSCLIP_TELEMETRY: "1" }, state({ enabled: true }), POSTHOG_PLACEHOLDER),
    ).toBe(true);
  });

  // THE hermetic-suite invariant, keyed-build form: the real project key is
  // baked into telemetry.ts, so a bare `telemetryDisabled({}, state())` is
  // now ON. What keeps every test that builds the real program inert is
  // vitest.config.ts exporting OSSCLIP_TELEMETRY=0 into the test env — these
  // two assertions pin both halves. If the first fails, the vitest env line
  // was removed; if the second fails, the env switch stopped winning —
  // either way the suite is one step from hitting the live network. Do not
  // delete this to make that convenient.
  it("the vitest env forces telemetry off for the whole suite", () => {
    expect(process.env.OSSCLIP_TELEMETRY).toBe("0");
    expect(telemetryDisabled(process.env, state({ enabled: true }))).toBe(true);
  });
});

describe("TelemetryStateSchema", () => {
  it("a corrupt FIELD resets alone — the rest of the file survives", () => {
    const s = TelemetryStateSchema.parse({
      anonymousId: "keep-me",
      enabled: "yes", // hand-edited to a non-boolean
      noticeShown: true,
      produceCount: 7,
      ratingAsked: 1,
      ratingDone: false,
    });
    expect(s.anonymousId).toBe("keep-me");
    expect(s.enabled).toBe(true);
    expect(s.produceCount).toBe(7);
  });
});

describe("assertSafeProps (the drift guard)", () => {
  it("rejects any key containing a forbidden substring, case-insensitively", () => {
    expect(() => assertSafeProps({ source_path: "x" })).toThrow(/source_path/);
    expect(() => assertSafeProps({ Transcript_len: 1 })).toThrow(/transcript/i);
    expect(() => assertSafeProps({ fileName: "a" })).toThrow(/file/);
    expect(() => assertSafeProps({ api_key_id: 1 })).toThrow(/key/);
  });
});

describe("Telemetry", () => {
  const fakeFetch = () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const impl = ((url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return Promise.resolve(new Response("{}", { status: 200 }));
    }) as typeof fetch;
    return { calls, impl };
  };

  // The invariant the whole test suite leans on: the key is real now, so
  // inertness comes from the vitest env (OSSCLIP_TELEMETRY=0). A Telemetry
  // built the way the real program builds one — over process.env — must
  // record nothing and fetch nothing under the suite. Removing this test
  // removes the only named guard on that assumption.
  it("record() is a no-op under the suite's forced-off env — the hermetic-suite invariant", async () => {
    const { calls, impl } = fakeFetch();
    const t = new Telemetry(process.env, state({ enabled: true }), impl);
    t.record("produce_completed", { duration_ms: 5 });
    await t.flush();
    expect(calls).toHaveLength(0);
  });

  it("a forbidden prop key drops the event instead of throwing at the user", async () => {
    const { calls, impl } = fakeFetch();
    const t = new Telemetry({}, state(), impl, ctx);
    t.record("bad_event", { source_path: "/tmp/x" });
    t.record("good_event", { duration_ms: 1 });
    await t.flush();
    const body = JSON.parse(String(calls[0].init.body)) as { batch: { event: string }[] };
    expect(body.batch.map((e) => e.event)).toEqual(["good_event"]);
  });
});
