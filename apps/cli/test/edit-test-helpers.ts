import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startEditServer as startEditServerActual, type EditServer } from "../src/edit";
import { isFetchHostilePort } from "./port-safety";

async function tryStartSafeEphemeral(
  args: Parameters<typeof startEditServerActual>,
): Promise<{ server?: EditServer; err?: unknown }> {
  try {
    const server = await startEditServerActual(...args);
    if (!isFetchHostilePort(Number(new URL(server.url).port))) return { server };
    server.close();
    return {};
  } catch (e) {
    if ((e as { code?: string }).code !== "EACCES") throw e;
    return { err: e };
  }
}

export const startTestEditServer = (async (...args: Parameters<typeof startEditServerActual>) => {
  const opts = args[1] as { port?: number } | undefined;
  if (opts?.port !== 0) return startEditServerActual(...args);
  let lastErr: unknown;
  for (let attempt = 0; attempt < 8; attempt++) {
    const res = await tryStartSafeEphemeral(args);
    if (res.server) return res.server;
    if (res.err) lastErr = res.err;
  }
  throw lastErr ?? new Error("edit-server test: no usable ephemeral port after 8 attempts");
}) as typeof startEditServerActual;

export const CLIP_CONTENT = "not-a-real-video";
export const SHARED_RECENTS = join(tmpdir(), "ossclip-test-recents");

export const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2, 3]);
export const GIF = Buffer.from("GIF89a\x01\x00\x01\x00\x00\x00\x00;", "latin1");
export const SVG = Buffer.from(`<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`);

export async function fixtureWorkdir(prefix = "ossclip-edit-"): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  await writeFile(
    join(dir, "render-props.json"),
    JSON.stringify({ videoFileName: "clip.mp4", sceneCues: [], captionLines: [], spans: [] }),
  );
  await writeFile(join(dir, "clip.mp4"), CLIP_CONTENT);
  return dir;
}

export async function recordCommand(dir: string, code: string, args: string[] = ["produce"]): Promise<void> {
  await writeFile(join(dir, "recorded.cjs"), code);
  await writeFile(
    join(dir, "command.json"),
    JSON.stringify({
      execPath: process.execPath,
      execArgv: [],
      script: join(dir, "recorded.cjs"),
      args,
      cwd: dir,
    }),
  );
}

export async function awaitRenderExit(url: string): Promise<{ exitCode: number | null; lines: string[] }> {
  let status = { running: true, exitCode: null as number | null, lines: [] as string[] };
  for (let i = 0; i < 50 && (status.running || status.exitCode === null); i++) {
    await new Promise((r) => setTimeout(r, 100));
    status = await (await fetch(`${url}/api/render/status`)).json();
  }
  return status;
}

export function postJson(url: string, payload: unknown): Promise<Response> {
  const headers = new Headers({ "content-type": "application/json" });
  return fetch(url, { method: "POST", headers, body: JSON.stringify(payload) });
}

export async function writeLibrary(
  lib: string,
  entries: { id: string; names: string[]; bytes?: Buffer; ext?: string }[],
): Promise<void> {
  for (const e of entries) await writeFile(join(lib, `${e.id}.${e.ext ?? "png"}`), e.bytes ?? PNG);
  await writeFile(
    join(lib, "library.json"),
    JSON.stringify({
      entries: entries.map((e) => ({ id: e.id, file: `${e.id}.${e.ext ?? "png"}`, names: e.names, kind: "logo" })),
    }),
  );
}

const PUBLISH_FIXTURE_PACK = {
  titles: ["How agents actually work", "5 agent mistakes", "Agents in 8 minutes"],
  description: "d",
  hashtags: ["#agents"],
  tags: [],
  linkedinPost: "authored linkedin post",
};

export const PUBLISH_TEST_ENV = { OSSCLIP_POSTIZ_API_KEY: "sekret" } as NodeJS.ProcessEnv;
export const PUBLISH_TEST_CFG = () => ({ postizUrl: "https://p.example.com" });
export const FAKE_PROBE = { duration: 60, width: 1920, height: 1080, fps: 30, hasAudio: true };
export const probeVideoStub = async (): Promise<typeof FAKE_PROBE> => FAKE_PROBE;

export const passthroughDelivery = async (
  _tools: unknown,
  _workdir: string,
  masterPath: string,
): Promise<{ path: string; encoded: boolean; probe: typeof FAKE_PROBE }> => ({
  path: masterPath,
  encoded: false,
  probe: FAKE_PROBE,
});

export const jsonRes = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export async function publishWorkdir(): Promise<{ dir: string; out: string }> {
  const dir = await fixtureWorkdir();
  const out = join(dir, "final.mp4");
  await writeFile(out, "rendered");
  await writeFile(join(dir, "youtube-aaaaaaaa.json"), JSON.stringify(PUBLISH_FIXTURE_PACK));
  await writeFile(
    join(dir, "command.json"),
    JSON.stringify({
      execPath: process.execPath,
      execArgv: [],
      script: join(dir, "recorded.cjs"),
      args: ["produce", "in.mp4"],
      cwd: dir,
      out,
    }),
  );
  return { dir, out };
}
