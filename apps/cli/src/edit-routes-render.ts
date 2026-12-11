import { spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { type IncomingMessage } from "node:http";
import { join, resolve } from "node:path";
import { OverrideDocSchema, outInsideInputFolderMessage, outPathInsideInput } from "@ossclip/core";
import { revealInFileManager } from "./open";
import { REVIEWED_SCENES_BASENAME, renderReplayArgs } from "./render-replay-args";
import { RecordedCommandSchema, recordedOutPath, type RecordedCommand } from "./cover";
import { expandHome } from "./paths";
import { atomicWriteJson, readRawBody, readRequestJson, type SendFn } from "./edit-http";
import { type EditContext } from "./edit-context";
import { invalidateChunksForWorkdir } from "./edit-routes-feedback";

async function parseRenderBody(req: IncomingMessage): Promise<{ customOut?: string; replan: boolean }> {
  let customOut: string | undefined;
  let replan = false;
  try {
    const raw = await readRawBody(req);
    if (raw.trim()) {
      const body = JSON.parse(raw) as { out?: string; replan?: boolean };
      if (typeof body.out === "string" && body.out.trim()) customOut = body.out.trim();
      replan = body.replan === true;
    }
  } catch {
    // ignore
  }
  return { customOut, replan };
}

function checkCustomOutNotInInput(cmd: RecordedCommand, args: string[], customOut: string): string | null {
  if (args[1] === undefined) return null;
  const inputAbs = resolve(cmd.cwd, expandHome(args[1]));
  let inputIsFolder = false;
  try {
    inputIsFolder = statSync(inputAbs).isDirectory();
  } catch {
    return null;
  }
  if (inputIsFolder && outPathInsideInput(resolve(cmd.cwd, expandHome(customOut)), inputAbs)) {
    return outInsideInputFolderMessage(inputAbs);
  }
  return null;
}

async function applyCustomOut(
  ctx: EditContext,
  cmd: RecordedCommand,
  args: string[],
  customOut: string,
): Promise<string[]> {
  const resolvedOut = resolve(cmd.cwd, expandHome(customOut));
  ctx.lastRenderOut = resolvedOut;
  const filteredArgs: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "-o" || args[i] === "--out") i++;
    else filteredArgs.push(args[i]!);
  }
  filteredArgs.push("--out", customOut);
  try {
    const updatedCmd = { ...cmd, out: resolvedOut, args: filteredArgs };
    await writeFile(ctx.commandPath(), `${JSON.stringify(updatedCmd, null, 2)}\n`);
  } catch {
    // best effort
  }
  return filteredArgs;
}

async function pinReviewedScenes(workdir: string, replan: boolean): Promise<string | undefined> {
  if (replan) return undefined;
  try {
    const production = JSON.parse(await readFile(join(workdir, "production.json"), "utf8")) as {
      scenes?: unknown;
    };
    if (Array.isArray(production.scenes) && production.scenes.length > 0) {
      const scenesPath = join(workdir, REVIEWED_SCENES_BASENAME);
      await writeFile(scenesPath, `${JSON.stringify(production.scenes, null, 2)}\n`);
      return scenesPath;
    }
  } catch {
    // no production.json or unwritable workdir
  }
  return undefined;
}

function spawnRenderChild(ctx: EditContext, cmd: RecordedCommand, args: string[]): void {
  ctx.renderLines = [];
  ctx.renderExit = null;
  ctx.renderStartedAt = Date.now();
  ctx.renderCancelled = false;
  const child = spawn(cmd.execPath, [...cmd.execArgv, cmd.script, ...args], {
    cwd: cmd.cwd,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, INIT_CWD: cmd.cwd, OSSCLIP_REPLAY_WORKDIR: ctx.workdir! },
  });
  ctx.renderChild = child;
  child.stdout?.on("data", ctx.pushLines);
  child.stderr?.on("data", ctx.pushLines);
  child.on("error", (err) => {
    ctx.renderLines.push(`spawn failed: ${err.message}`);
    ctx.renderExit = 1;
    ctx.renderChild = null;
  });
  child.on("exit", (code) => {
    ctx.renderExit = code ?? 1;
    ctx.renderChild = null;
  });
}

async function handlePostRender(ctx: EditContext, req: IncomingMessage, send: SendFn): Promise<void> {
  if (!ctx.workdir) return send(409, { error: "no workdir open" });
  if (ctx.renderChild) return send(409, { error: "a render is already running" });
  if (!existsSync(ctx.commandPath())) {
    return send(412, {
      error:
        "no command.json in this workdir — run `ossclip produce` once from " +
        "the terminal so the invocation is recorded, then Render can replay it",
    });
  }
  const { customOut, replan } = await parseRenderBody(req);
  const parsed = RecordedCommandSchema.safeParse(JSON.parse(await readFile(ctx.commandPath(), "utf8")));
  if (!parsed.success) return send(500, { error: `command.json is not valid: ${parsed.error.message}` });
  const cmd = parsed.data;
  let args = cmd.args[0] === "produce" ? [...cmd.args] : ["produce", ...cmd.args];
  if (customOut !== undefined) {
    const insideErr = checkCustomOutNotInInput(cmd, args, customOut);
    if (insideErr !== null) return send(400, { error: insideErr });
    args = await applyCustomOut(ctx, cmd, args, customOut);
  }
  const scenesPath = await pinReviewedScenes(ctx.workdir, replan);
  spawnRenderChild(ctx, cmd, renderReplayArgs(args, { scenesPath, replan }));
  send(202, { ok: true });
}

function handleRenderCancel(ctx: EditContext, send: SendFn): void {
  if (!ctx.renderChild) return send(409, { error: "no render is running" });
  ctx.renderCancelled = true;
  ctx.renderChild.kill();
  send(202, { ok: true });
}

function handleRenderStatus(ctx: EditContext, send: SendFn): void {
  send(200, {
    running: ctx.renderChild !== null,
    exitCode: ctx.renderExit,
    lines: ctx.renderLines,
    startedAt: ctx.renderStartedAt,
    cancelled: ctx.renderCancelled,
  });
}

async function handleRevealOutput(ctx: EditContext, send: SendFn): Promise<void> {
  if (!ctx.workdir) return send(409, { error: "no workdir open" });
  const cmd = await ctx.readCommandRecord();
  const out = ctx.lastRenderOut ?? (cmd === null ? null : recordedOutPath(cmd));
  if (out === null) return send(412, { error: "no recorded output path in this workdir" });
  if (!existsSync(out)) return send(404, { error: `no output at ${out} yet` });
  (ctx.opts.reveal ?? revealInFileManager)(out);
  send(200, { ok: true, path: out });
}

async function handlePutOverrides(ctx: EditContext, req: IncomingMessage, send: SendFn): Promise<void> {
  if (!ctx.workdir) return send(409, { error: "no workdir open" });
  const parsed = OverrideDocSchema.safeParse(await readRequestJson(req, false));
  if (!parsed.success) return send(400, { error: parsed.error.message });
  await atomicWriteJson(ctx.overridesPath(), parsed.data);
  await invalidateChunksForWorkdir(ctx.workdir);
  send(200, { ok: true });
}

type RenderHandler = (ctx: EditContext, req: IncomingMessage, send: SendFn) => Promise<void> | void;

const RENDER_ROUTES: Record<string, RenderHandler> = {
  "POST /api/render": (ctx, req, send) => handlePostRender(ctx, req, send),
  "POST /api/render/cancel": (ctx, _req, send) => handleRenderCancel(ctx, send),
  "GET /api/render/status": (ctx, _req, send) => handleRenderStatus(ctx, send),
  "POST /api/reveal-output": (ctx, _req, send) => handleRevealOutput(ctx, send),
  "PUT /api/overrides": (ctx, req, send) => handlePutOverrides(ctx, req, send),
};

export async function handleRenderRoute(
  ctx: EditContext,
  req: IncomingMessage,
  url: URL,
  send: SendFn,
): Promise<boolean> {
  const handler = RENDER_ROUTES[`${req.method ?? "GET"} ${url.pathname}`];
  if (!handler) return false;
  await handler(ctx, req, send);
  return true;
}
