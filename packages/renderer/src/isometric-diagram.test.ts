import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  ISOMETRIC_NODE_KINDS,
  IsometricDiagramSchema,
  type IsometricDiagramInput,
} from "../../core/src/isometric-diagram-schema";
import { IsometricDiagramSceneProps } from "../../core/src/scene-registry";
import {
  buildFfmpegRawPipeArgs,
  rasterizeIsometricDiagramPng,
  renderIsometricDiagramClip,
} from "./isometric-diagram-render";
import { rasterizeSvgBufferToPng } from "./canvas-svg-utils";
import { prepareIsometricDiagram } from "./isometric-diagram-canvas";
import { renderIsometricDiagramSvg } from "./isometric-diagram-svg";

const hasFfmpeg = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function makeSampleDiagramInput(): IsometricDiagramInput {
  return {
    eyebrow: "ARCHITECTURE OVERVIEW",
    title: "Deterministic Video Pipeline",
    durationSec: 4,
    fps: 30,
    width: 1280,
    height: 720,
    stepDurationSec: 1.0,
    nodes: [
      {
        id: "client",
        label: "Browser UI",
        sublabel: "React + Canvas",
        kind: "browser",
        x: 0,
        y: 0,
        accent: "teal",
        step: 0,
      },
      {
        id: "orch",
        label: "Orchestrator",
        sublabel: "Job Queue",
        kind: "orchestrator",
        x: 1,
        y: 0,
        accent: "amber",
        step: 1,
      },
      {
        id: "db",
        label: "Postgres",
        sublabel: "Primary Store",
        kind: "database",
        x: 2,
        y: 1,
        accent: "coral",
        step: 2,
      },
    ],
    edges: [
      {
        from: "client",
        to: "orch",
        label: "HTTPS / JSON",
        accent: "teal",
        step: 1,
      },
      {
        from: "orch",
        to: "db",
        label: "SQL",
        dashed: true,
        accent: "amber",
        step: 2,
      },
    ],
    callouts: [
      {
        targetNodeId: "orch",
        text: "Retries on transient failure",
        accent: "amber",
        step: 1,
      },
    ],
  };
}

function extractNodeOpacity(svg: string, nodeId: string): number {
  const match = svg.match(new RegExp(`data-node-id="${nodeId}"[^>]*opacity="([^"]+)"`));
  if (!match?.[1]) {
    throw new Error(`Missing opacity attribute for node "${nodeId}"`);
  }
  return Number(match[1]);
}

function extractPulseCoords(svg: string, edgeId: string): { cx: number; cy: number } {
  const match = svg.match(
    new RegExp(`data-pulse-edge="${edgeId}"\\s+cx="([^"]+)"\\s+cy="([^"]+)"`),
  );
  if (!match?.[1] || !match[2]) {
    throw new Error(`Missing pulse dot for edge "${edgeId}"`);
  }
  return { cx: Number(match[1]), cy: Number(match[2]) };
}

describe("IsometricDiagramSchema", () => {
  it("parses a valid diagram and populates defaults", () => {
    const parsed = IsometricDiagramSchema.parse({
      title: "Minimal Stack",
      nodes: [{ id: "srv", label: "API", kind: "server", x: 0, y: 0 }],
    });

    expect(parsed.durationSec).toBe(6);
    expect(parsed.fps).toBe(30);
    expect(parsed.width).toBe(1920);
    expect(parsed.height).toBe(1080);
    expect(parsed.stepDurationSec).toBe(1);
    expect(parsed.edges).toEqual([]);
    expect(parsed.callouts).toEqual([]);
    expect(parsed.nodes[0]).toMatchObject({
      id: "srv",
      z: 0,
      accent: "teal",
      step: 0,
    });
  });

  it("supports up to 24 nodes and customIcon definitions in schema and scene props", () => {
    const nodes = Array.from({ length: 24 }, (_, i) => ({
      id: `n-${i}`,
      label: `Node ${i}`,
      kind: ISOMETRIC_NODE_KINDS[i % ISOMETRIC_NODE_KINDS.length]!,
      x: i % 6,
      y: Math.floor(i / 6),
      ...(i === 0
        ? {
            customIcon: {
              paths: ["M0,-10 L10,10 L-10,10 Z"],
              fill: true,
            },
          }
        : {}),
    }));

    const parsedSchema = IsometricDiagramSchema.parse({
      title: "Large Topology",
      nodes,
    });
    expect(parsedSchema.nodes).toHaveLength(24);
    expect(parsedSchema.nodes[0]?.customIcon).toEqual({
      paths: ["M0,-10 L10,10 L-10,10 Z"],
      fill: true,
    });

    const parsedSceneProps = IsometricDiagramSceneProps.parse({
      title: "Large Scene Topology",
      nodes,
    });
    expect(parsedSceneProps.nodes).toHaveLength(24);
    expect(parsedSceneProps.nodes[0]?.customIcon?.fill).toBe(true);
  });

  it("rejects duplicate node IDs and broken edge/callout references", () => {
    const dupNodes = IsometricDiagramSchema.safeParse({
      title: "Dupes",
      nodes: [
        { id: "a", label: "A1", kind: "server", x: 0, y: 0 },
        { id: "a", label: "A2", kind: "laptop", x: 1, y: 0 },
      ],
    });
    expect(dupNodes.success).toBe(false);

    const badEdge = IsometricDiagramSchema.safeParse({
      title: "Bad Edge",
      nodes: [{ id: "a", label: "A", kind: "server", x: 0, y: 0 }],
      edges: [{ from: "a", to: "missing" }],
    });
    expect(badEdge.success).toBe(false);

    const badCallout = IsometricDiagramSchema.safeParse({
      title: "Bad Callout",
      nodes: [{ id: "a", label: "A", kind: "server", x: 0, y: 0 }],
      callouts: [{ targetNodeId: "missing", text: "Note" }],
    });
    expect(badCallout.success).toBe(false);
  });

  it("rejects invalid node kinds and empty nodes list", () => {
    const badKind = IsometricDiagramSchema.safeParse({
      title: "Bad Kind",
      nodes: [{ id: "a", label: "A", kind: "spaceship", x: 0, y: 0 }],
    });
    expect(badKind.success).toBe(false);

    const emptyNodes = IsometricDiagramSchema.safeParse({
      title: "Empty",
      nodes: [],
    });
    expect(emptyNodes.success).toBe(false);
  });
});

describe("renderIsometricDiagramSvg", () => {
  it("progressively reveals steps across t=0, t=1.5, and t=3.0", () => {
    const spec = IsometricDiagramSchema.parse(makeSampleDiagramInput());

    const svg0 = renderIsometricDiagramSvg(spec, 0);
    const svg15 = renderIsometricDiagramSvg(spec, 1.5);
    const svg30 = renderIsometricDiagramSvg(spec, 3.0);

    // Canvas and border aesthetic checks
    expect(svg0).toContain('fill="#0b0f12"');
    expect(svg0).toContain('stroke="#161d22"');
    expect(svg0).toContain("ARCHITECTURE OVERVIEW");
    expect(svg0).toContain("Deterministic Video Pipeline");

    // t = 0: step 0 visible, steps 1 & 2 hidden
    expect(extractNodeOpacity(svg0, "client")).toBe(1);
    expect(extractNodeOpacity(svg0, "orch")).toBe(0);
    expect(extractNodeOpacity(svg0, "db")).toBe(0);

    // t = 1.5: steps 0 & 1 visible, step 2 still hidden
    expect(extractNodeOpacity(svg15, "client")).toBe(1);
    expect(extractNodeOpacity(svg15, "orch")).toBe(1);
    expect(extractNodeOpacity(svg15, "db")).toBe(0);

    // t = 3.0: all steps visible
    expect(extractNodeOpacity(svg30, "client")).toBe(1);
    expect(extractNodeOpacity(svg30, "orch")).toBe(1);
    expect(extractNodeOpacity(svg30, "db")).toBe(1);
  });

  it("animates traveling pulse dots along revealed edges", () => {
    const spec = IsometricDiagramSchema.parse(makeSampleDiagramInput());

    const svg15 = renderIsometricDiagramSvg(spec, 1.5);
    const svg21 = renderIsometricDiagramSvg(spec, 2.1);

    const pos15 = extractPulseCoords(svg15, "client-&gt;orch");
    const pos21 = extractPulseCoords(svg21, "client-&gt;orch");

    const movedDistance = Math.hypot(pos21.cx - pos15.cx, pos21.cy - pos15.cy);
    expect(movedDistance).toBeGreaterThan(5);
  });

  it("escapes XML special characters safely in all text fields", () => {
    const spec = IsometricDiagramSchema.parse({
      eyebrow: `R&D <Alpha> "v1"`,
      title: `Auth & Token <Flow> 'Prod'`,
      nodes: [
        {
          id: "n1",
          label: `API <Gateway> & "Proxy"`,
          sublabel: `OAuth '2.0' <strict>`,
          kind: "token",
          x: 0,
          y: 0,
        },
        {
          id: "n2",
          label: `Mail & Alerts`,
          kind: "mail",
          x: 1,
          y: 0,
        },
      ],
      edges: [{ from: "n1", to: "n2", label: `TLS <1.3> & mTLS` }],
      callouts: [{ targetNodeId: "n1", text: `Validates <JWT> & "claims"` }],
    });

    const svg = renderIsometricDiagramSvg(spec, 1.5);
    expect(svg).toContain("R&amp;D &lt;ALPHA&gt; &quot;V1&quot;");
    expect(svg).toContain("Auth &amp; Token &lt;Flow&gt; &apos;Prod&apos;");
    expect(svg).toContain("API &lt;Gateway&gt; &amp; &quot;Proxy&quot;");
    expect(svg).toContain("OAuth &apos;2.0&apos; &lt;strict&gt;");
    expect(svg).toContain("TLS &lt;1.3&gt; &amp; mTLS");
    expect(svg).toContain("Validates &lt;JWT&gt; &amp; &quot;claims&quot;");
    expect(svg).not.toContain("<Gateway>");
    expect(svg).not.toContain("<Flow>");
  });

  it("renders all supported isometric node kinds deterministically", () => {
    const spec = IsometricDiagramSchema.parse({
      title: "All Node Kinds",
      nodes: ISOMETRIC_NODE_KINDS.map((kind, i) => ({
        id: `node-${kind}`,
        label: kind,
        kind,
        x: i % 5,
        y: Math.floor(i / 5),
        z: i % 2 === 0 ? 0 : 0.4,
      })),
    });

    const svgA = renderIsometricDiagramSvg(spec, 2);
    const svgB = renderIsometricDiagramSvg(spec, 2);
    expect(svgA).toBe(svgB);
    for (const kind of ISOMETRIC_NODE_KINDS) {
      expect(svgA).toContain(`data-node-id="node-${kind}"`);
    }
  });
});

describe("isometric diagram PNG rasterization", () => {
  it("rasterizes a frame to a valid PNG buffer with @napi-rs/canvas", async () => {
    const spec = IsometricDiagramSchema.parse({
      ...makeSampleDiagramInput(),
      width: 640,
      height: 360,
    });

    const pngBuffer = await rasterizeIsometricDiagramPng(spec, 3.0);
    expect(pngBuffer.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
    expect(pngBuffer.readUInt32BE(16)).toBe(640);
    expect(pngBuffer.readUInt32BE(20)).toBe(360);
  });

  it("rasterizes all 10 built-in glyphs, customIcon nodes, and 24-node auto-fit layout", async () => {
    const nodes = [
      ...ISOMETRIC_NODE_KINDS.map((kind, i) => ({
        id: `kind-${kind}`,
        label: kind,
        kind,
        x: i % 6,
        y: Math.floor(i / 6),
        step: 0,
      })),
      {
        id: "custom-stroke",
        label: "Custom Stroke",
        kind: "server" as const,
        x: 4,
        y: 1,
        step: 0,
        customIcon: {
          paths: ["M-8,0 L0,-8 L8,0 L0,8 Z", "M-3,0 L3,0"],
          fill: false,
        },
      },
      {
        id: "custom-fill",
        label: "Custom Fill",
        kind: "globe" as const,
        x: 5,
        y: 1,
        step: 0,
        customIcon: {
          paths: ["M0,-9 L8,7 L-8,7 Z"],
          fill: true,
        },
      },
      ...Array.from({ length: 12 }, (_, idx) => ({
        id: `extra-${idx}`,
        label: `Extra ${idx}`,
        kind: ISOMETRIC_NODE_KINDS[idx % ISOMETRIC_NODE_KINDS.length]!,
        x: idx % 6,
        y: 2 + Math.floor(idx / 6),
        step: 0,
      })),
    ];

    const spec = IsometricDiagramSchema.parse({
      title: "All Glyphs + Custom Icons + 24 Nodes",
      width: 960,
      height: 540,
      nodes,
    });

    const pngBuffer = await rasterizeIsometricDiagramPng(spec, 2.0);
    expect(pngBuffer.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
    expect(pngBuffer.readUInt32BE(16)).toBe(960);
    expect(pngBuffer.readUInt32BE(20)).toBe(540);
  });

  it("builds rawvideo RGBA ffmpeg pipe args with configurable preset and crf", () => {
    const defaultArgs = buildFfmpegRawPipeArgs(1080, 1080, 30, "/tmp/out.mp4");
    expect(defaultArgs).toContain("rawvideo");
    expect(defaultArgs).toContain("rgba");
    expect(defaultArgs).toContain("1080x1080");
    expect(defaultArgs).toContain("30");
    expect(defaultArgs).toContain("veryfast");

    const fastArgs = buildFfmpegRawPipeArgs(640, 360, 30, "/tmp/fast.mp4", "ultrafast", 14);
    expect(fastArgs).toContain("ultrafast");
    expect(fastArgs).toContain("14");
  });

  it("precomputes offscreen backdrop, header, and customIcon Path2D cache once per clip", () => {
    const spec = IsometricDiagramSchema.parse({
      eyebrow: "CACHE TEST",
      title: "Prepared Context",
      width: 640,
      height: 360,
      nodes: [
        {
          id: "c1",
          label: "Custom",
          kind: "server",
          x: 0,
          y: 0,
          customIcon: { paths: ["M-6,-6 L6,6"], fill: false },
        },
      ],
    });
    const prep = prepareIsometricDiagram(spec);
    expect(prep.backdropCanvas.width).toBe(640);
    expect(prep.backdropCanvas.height).toBe(360);
    expect(prep.headerCanvas.width).toBe(640);
    expect(prep.customPaths.get("c1")).toHaveLength(1);
  });

  it("rasterizes SVG buffers to PNG via @napi-rs/canvas without sharp", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><rect width="100" height="50" fill="#2dd4bf"/></svg>`;
    const png = await rasterizeSvgBufferToPng(Buffer.from(svg), 200, 100, "cover");
    expect(png.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
    expect(png.readUInt32BE(16)).toBe(200);
    expect(png.readUInt32BE(20)).toBe(100);
  });

  it.skipIf(!hasFfmpeg)("renders a valid MP4 clip via rawvideo RGBA pipe", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "clipyk-iso-mp4-"));
    try {
      const spec = IsometricDiagramSchema.parse({
        ...makeSampleDiagramInput(),
        width: 320,
        height: 240,
        fps: 10,
        durationSec: 0.3,
      });
      const outMp4 = join(tempDir, "diagram.mp4");
      const writtenPath = await renderIsometricDiagramClip(spec, outMp4, { ffmpegPath: "ffmpeg" });
      expect(writtenPath).toBe(outMp4);

      const bytes = await readFile(outMp4);
      expect(bytes.length).toBeGreaterThan(512);
      expect(bytes.subarray(4, 8).toString("ascii")).toBe("ftyp");
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it("writes a valid PNG file when renderIsometricDiagramClip targets a .png path", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "clipyk-iso-diagram-"));
    try {
      const spec = IsometricDiagramSchema.parse({
        ...makeSampleDiagramInput(),
        width: 640,
        height: 360,
      });
      const outPng = join(tempDir, "preview.png");
      const writtenPath = await renderIsometricDiagramClip(spec, outPng);
      expect(writtenPath).toBe(outPng);

      const bytes = await readFile(outPng);
      expect(bytes.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it("renders Yoga-laid-out 3D isometric story diagrams from fixtures/call-router-diagram.json", async () => {
    const raw = await readFile(
      join(import.meta.dirname, "../../../fixtures/call-router-diagram.json"),
      "utf8",
    );
    const spec = IsometricDiagramSchema.parse(JSON.parse(raw));
    expect(spec.story?.confidenceMeter?.thresholdPct).toBe(90);

    const pngRed = await rasterizeIsometricDiagramPng(spec, 3.0);
    const pngFinal = await rasterizeIsometricDiagramPng(spec, 54.0);
    expect(pngRed.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
    expect(pngFinal.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
    expect(pngFinal.readUInt32BE(16)).toBe(1166);
    expect(pngFinal.readUInt32BE(20)).toBe(620);
    expect(pngRed.equals(pngFinal)).toBe(false);
  });
});
