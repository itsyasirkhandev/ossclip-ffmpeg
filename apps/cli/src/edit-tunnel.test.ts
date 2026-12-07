import { describe, expect, it } from "vitest";
import { checkEditRequest } from "./edit-origin";
import { parseCloudflaredTunnelUrl, startCloudflareTunnel } from "./edit-tunnel";

describe("parseCloudflaredTunnelUrl", () => {
  it("extracts the public URL from real cloudflared banner lines", () => {
    const banner = [
      "2026-12-07T05:00:00Z INF +--------------------------------------------------------------------------------------------+",
      "2026-12-07T05:00:00Z INF |  Your quick Tunnel has been created! Visit it at (it may take some time to be reachable):  |",
      "2026-12-07T05:00:00Z INF |  https://gentle-river-4821.trycloudflare.com                                               |",
      "2026-12-07T05:00:00Z INF +--------------------------------------------------------------------------------------------+",
    ].join("\n");

    expect(parseCloudflaredTunnelUrl(banner)).toBe("https://gentle-river-4821.trycloudflare.com");
  });

  it("normalizes uppercase hostnames and ignores trailing slashes", () => {
    expect(
      parseCloudflaredTunnelUrl("INF url=https://Bright-Oak-99.TryCloudflare.com/ ready"),
    ).toBe("https://bright-oak-99.trycloudflare.com");
  });

  it.each([
    ["2026-12-07T05:00:00Z INF Starting tunnel"],
    ["2026-12-07T05:00:00Z INF Requesting new quick Tunnel on trycloudflare.com..."],
    ["http://gentle-river-4821.trycloudflare.com"],
    ["https://trycloudflare.com"],
    ["https://gentle-river-4821.trycloudflare.com.evil.example"],
    [""],
  ])("returns null for non-matching line %j", (line) => {
    expect(parseCloudflaredTunnelUrl(line)).toBeNull();
  });
});

describe("checkEditRequest with extraAllowedHosts", () => {
  const tunnelHost = "gentle-river-4821.trycloudflare.com";
  const allowedHosts = new Set([tunnelHost]);

  it("accepts exact tunnel Host with no Origin", () => {
    expect(checkEditRequest({ host: tunnelHost }, allowedHosts)).toEqual({ ok: true });
  });

  it("accepts exact tunnel Host (case-insensitive) and exact tunnel Origin", () => {
    expect(
      checkEditRequest(
        { host: "GENTLE-RIVER-4821.TRYCLOUDFLARE.COM", origin: `https://${tunnelHost}` },
        allowedHosts,
      ),
    ).toEqual({ ok: true });
  });

  it("continues accepting loopback Host and Origin when extraAllowedHosts is set", () => {
    expect(
      checkEditRequest(
        { host: "127.0.0.1:5174", origin: "http://127.0.0.1:5174" },
        allowedHosts,
      ),
    ).toEqual({ ok: true });
  });

  it("rejects a different trycloudflare.com subdomain in Host", () => {
    const verdict = checkEditRequest(
      { host: "other-tunnel-9999.trycloudflare.com" },
      allowedHosts,
    );
    expect(verdict.ok).toBe(false);
  });

  it("rejects a different trycloudflare.com subdomain in Origin", () => {
    const verdict = checkEditRequest(
      { host: tunnelHost, origin: "https://other-tunnel-9999.trycloudflare.com" },
      allowedHosts,
    );
    expect(verdict.ok).toBe(false);
  });

  it("rejects unrelated origins even when Host matches the tunnel", () => {
    const verdict = checkEditRequest(
      { host: tunnelHost, origin: "https://evil.example" },
      allowedHosts,
    );
    expect(verdict.ok).toBe(false);
  });

  it("never treats wildcard entries in extraAllowedHosts as wildcards", () => {
    const wildcardSet = new Set(["*.trycloudflare.com"]);
    const verdict = checkEditRequest({ host: tunnelHost }, wildcardSet);
    expect(verdict.ok).toBe(false);
  });
});

describe("startCloudflareTunnel", () => {
  it("rejects with an install hint when cloudflared is missing", async () => {
    await expect(
      startCloudflareTunnel("http://127.0.0.1:5174", {
        cloudflaredBin: "nonexistent-cloudflared-binary-for-test",
        timeoutMs: 2_000,
      }),
    ).rejects.toThrow(/cloudflared not found/i);
  });
});
