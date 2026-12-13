import { describe, expect, it, vi } from "vite-plus/test";
import {
  ICONIFY_LOGO_PREFIXES,
  applySvgBackground,
  fetchIconifySvg,
  iconifyDisplayName,
  iconifySvgUrl,
  isValidHexColor,
  parseIconifyId,
  searchIconify,
} from "../src/iconify";
import { applySvgTint, updateSvgBackground } from "../src/svg-style";

const SAMPLE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/></svg>';

describe("iconify helpers", () => {
  it("validates prefix:name ids and rejects traversal or garbage", () => {
    expect(parseIconifyId("logos:react")).toEqual({ prefix: "logos", name: "react" });
    expect(parseIconifyId("simple-icons:next-dot-js")).toEqual({
      prefix: "simple-icons",
      name: "next-dot-js",
    });
    expect(parseIconifyId("../etc:passwd")).toBeNull();
    expect(parseIconifyId("logos/react")).toBeNull();
    expect(parseIconifyId("logos:React")).toBeNull();
    expect(parseIconifyId("")).toBeNull();
  });

  it("validates 3-digit and 6-digit hex colors", () => {
    expect(isValidHexColor("#fff")).toBe(true);
    expect(isValidHexColor("#00E5A3")).toBe(true);
    expect(isValidHexColor("red")).toBe(false);
    expect(isValidHexColor("#12345")).toBe(false);
  });

  it("derives readable display names and strips trailing noise suffixes", () => {
    expect(iconifyDisplayName("logos:react")).toBe("React");
    expect(iconifyDisplayName("skill-icons:nextjs-dark")).toBe("Nextjs");
    expect(iconifyDisplayName("logos:google-cloud-icon")).toBe("Google Cloud");
    expect(iconifyDisplayName("logos:go")).toBe("GO");
  });

  it("builds SVG URLs with height and optional color", () => {
    expect(iconifySvgUrl("logos:react")).toBe(
      "https://api.iconify.design/logos/react.svg?height=256",
    );
    expect(iconifySvgUrl("simple-icons:github", { color: "#FFFFFF", height: 128 })).toBe(
      "https://api.iconify.design/simple-icons/github.svg?height=128&color=%23FFFFFF",
    );
    expect(() => iconifySvgUrl("bad/id")).toThrow(/invalid Iconify icon id/);
    expect(() => iconifySvgUrl("logos:react", { color: "not-a-color" })).toThrow(
      /invalid hex color/,
    );
  });

  it("searches Iconify with brand logo prefixes by default and all icons when requested", async () => {
    const calls: string[] = [];
    const fakeFetch = vi.fn(async (input: string | URL | Request) => {
      calls.push(String(input));
      return new Response(
        JSON.stringify({
          icons: ["logos:react", "simple-icons:react"],
          total: 2,
          collections: {
            logos: { name: "SVG Logos", palette: true },
            "simple-icons": { name: "Simple Icons", palette: false },
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const logos = await searchIconify("react", { fetch: fakeFetch });
    expect(calls[0]).toContain(`prefixes=${encodeURIComponent(ICONIFY_LOGO_PREFIXES.join(","))}`);
    expect(logos.total).toBe(2);
    expect(logos.icons).toEqual([
      {
        id: "logos:react",
        prefix: "logos",
        name: "react",
        displayName: "React",
        collectionName: "SVG Logos",
        hasPalette: true,
      },
      {
        id: "simple-icons:react",
        prefix: "simple-icons",
        name: "react",
        displayName: "React",
        collectionName: "Simple Icons",
        hasPalette: false,
      },
    ]);

    await searchIconify("react", { scope: "all", limit: 12, fetch: fakeFetch });
    expect(calls[1]).not.toContain("prefixes=");
    expect(calls[1]).toContain("limit=12");
  });

  it("fetches and sniffs SVG bytes, refusing non-SVG responses", async () => {
    const svgFetch = vi.fn(
      async () => new Response(SAMPLE_SVG, { status: 200 }),
    ) as unknown as typeof fetch;
    const bytes = await fetchIconifySvg("logos:react", { fetch: svgFetch });
    expect(new TextDecoder().decode(bytes)).toContain("<svg");

    const htmlFetch = vi.fn(
      async () => new Response("<html>not svg</html>", { status: 200 }),
    ) as unknown as typeof fetch;
    await expect(fetchIconifySvg("logos:react", { fetch: htmlFetch })).rejects.toThrow(
      /did not return an SVG/,
    );
  });
});

describe("applySvgBackground", () => {
  it("expands viewBox with padding and inserts a rounded background rect", () => {
    const raw = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M0 0h100"/></svg>',
    );
    const out = Buffer.from(applySvgBackground(raw, "#FFFFFF")).toString("utf8");
    expect(out).toContain('viewBox="-16 -16 132 132"');
    expect(out).toContain(
      '<rect data-ossclip-bg="1" x="-16" y="-16" width="132" height="132" rx="21.12" fill="#ffffff"/>',
    );
  });

  it("rejects invalid background hex colors", () => {
    const raw = Buffer.from('<svg viewBox="0 0 24 24"></svg>');
    expect(() => applySvgBackground(raw, "not-a-color")).toThrow(/invalid background hex color/i);
  });
});

describe("svg-style lossless update and tint", () => {
  it("adds, updates, and removes SVG background cleanly and tints monochrome icons", () => {
    const raw = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" d="M0 0h24"/></svg>',
    );
    const withWhite = updateSvgBackground(raw, "#FFFFFF");
    expect(Buffer.from(withWhite).toString("utf8")).toContain('data-ossclip-bg="1"');
    const withDark = updateSvgBackground(withWhite, "#111116");
    const darkStr = Buffer.from(withDark).toString("utf8");
    expect(darkStr).toContain('fill="#111116"');
    expect(darkStr.match(/data-ossclip-bg="1"/g)?.length).toBe(1);

    const tinted = Buffer.from(applySvgTint(withDark, "#00E5A3")).toString("utf8");
    expect(tinted).toContain('fill="#00e5a3"');
    expect(tinted).toContain('fill="#111116"');

    const stripped = Buffer.from(updateSvgBackground(withDark, null)).toString("utf8");
    expect(stripped).not.toContain('data-ossclip-bg="1"');
    expect(stripped).toContain('viewBox="0 0 24 24"');
  });
});
