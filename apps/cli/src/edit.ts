import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { checkEditRequest } from "./edit-origin";
import { type EditServer, type EditServerOptions, type SendFn } from "./edit-http";
import { createEditContext, type EditContext } from "./edit-context";
import { handleCoreRoute } from "./edit-routes-core";
import { handleRenderRoute } from "./edit-routes-render";
import { handleThumbnailRoute } from "./edit-routes-thumbnail";
import { handleYoutubeRoute } from "./edit-routes-youtube";
import { handlePublishRoute } from "./edit-routes-publish";
import { handleCoverRoute } from "./edit-routes-cover";
import { handleFeedbackAndChunkRoutes } from "./edit-routes-feedback";
import { handleMediaAndStaticRoute } from "./edit-routes-media";

export {
  recordRecentProject,
  resolveEditorPageDir,
  type EditServer,
} from "./edit-http";

type RouteGroup = (
  ctx: EditContext,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  send: SendFn,
) => Promise<boolean>;

const ROUTE_GROUPS: readonly RouteGroup[] = [
  (ctx, req, _res, url, send) => handleCoreRoute(ctx, req, url, send),
  (ctx, req, _res, url, send) => handleRenderRoute(ctx, req, url, send),
  handleThumbnailRoute,
  (ctx, req, _res, url, send) => handleYoutubeRoute(ctx, req, url, send),
  (ctx, req, _res, url, send) => handlePublishRoute(ctx, req, url, send),
  handleCoverRoute,
  (ctx, req, res) => handleFeedbackAndChunkRoutes(req, res, ctx),
  handleMediaAndStaticRoute,
];

async function dispatchEditRequest(
  ctx: EditContext,
  req: IncomingMessage,
  res: ServerResponse,
  send: SendFn,
): Promise<void> {
  const url = new URL(req.url ?? "/", "http://localhost");
  for (const group of ROUTE_GROUPS) {
    if (await group(ctx, req, res, url, send)) return;
  }
  send(404, { error: "not found" });
}

export async function startEditServer(
  workdirArg?: string,
  opts: EditServerOptions = {},
): Promise<EditServer> {
  const ctx = createEditContext(opts);
  if (workdirArg !== undefined) await ctx.openWorkdir(workdirArg);

  const server = createServer((req, res) => {
    const send: SendFn = (code, body) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const verdict = checkEditRequest(
      { host: req.headers.host, origin: req.headers.origin },
      opts.allowedHosts,
    );
    if (!verdict.ok) return send(403, { error: verdict.reason });

    void dispatchEditRequest(ctx, req, res, send).catch((err) => {
      send(500, { error: err instanceof Error ? err.message : String(err) });
    });
  });

  await new Promise<void>((res, rej) => {
    const onError = (err: Error): void => rej(err);
    server.once("error", onError);
    server.listen(opts.port ?? 5174, "127.0.0.1", () => {
      server.off("error", onError);
      res();
    });
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : (opts.port ?? 5174);
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => {
      ctx.renderChild?.kill();
      server.close();
    },
  };
}
