import { spawn, type ChildProcess } from "node:child_process";

const TRY_CLOUDFLARE_URL_RE =
  /https:\/\/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.trycloudflare\.com(?=$|[\s|"'<>)/])/i;
const DEFAULT_TIMEOUT_MS = 15_000;
const ROLLING_TAIL_CHARS = 512;

export interface TunnelHandle {
  url: string;
  hostname: string;
  close: () => void;
}

/** Extracts `https://<subdomain>.trycloudflare.com` from cloudflared log output. */
export function parseCloudflaredTunnelUrl(chunk: string): string | null {
  const match = TRY_CLOUDFLARE_URL_RE.exec(chunk);
  return match === null ? null : match[0].toLowerCase();
}

function isEnoentError(err: Error): boolean {
  return "code" in err && err.code === "ENOENT";
}

function formatSpawnError(bin: string, err: Error): Error {
  if (isEnoentError(err)) {
    return new Error(
      `cloudflared not found ("${bin}"). Install it to use --tunnel: ` +
        "brew install cloudflared (macOS), winget install Cloudflare.cloudflared (Windows), " +
        "or https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/",
    );
  }
  return new Error(`failed to start cloudflared ("${bin}"): ${err.message}`);
}

function makeTunnelHandle(url: string, child: ChildProcess): TunnelHandle {
  return {
    url,
    hostname: new URL(url).hostname.toLowerCase(),
    close: () => {
      if (!child.killed) child.kill();
    },
  };
}

/**
 * Spawns a Cloudflare Quick Tunnel (`cloudflared tunnel --url <localUrl> --no-autoupdate`)
 * and resolves once the public `trycloudflare.com` URL is printed.
 */
export function startCloudflareTunnel(
  localUrl: string,
  opts?: { cloudflaredBin?: string; timeoutMs?: number },
): Promise<TunnelHandle> {
  const bin = opts?.cloudflaredBin ?? "cloudflared";
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const child = spawn(bin, ["tunnel", "--url", localUrl, "--no-autoupdate"], {
    stdio: ["ignore", "pipe", "pipe"],
  });

  return new Promise<TunnelHandle>((resolve, reject) => {
    let settled = false;
    let tail = "";

    const cleanupListeners = (): void => {
      clearTimeout(timer);
      child.stdout?.off("data", onData);
      child.stderr?.off("data", onData);
      child.off("error", onError);
      child.off("exit", onExit);
    };

    const fail = (err: Error): void => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      if (!child.killed) child.kill();
      reject(err);
    };

    const onData = (chunk: Buffer | string): void => {
      if (settled) return;
      const combined = tail + chunk.toString();
      const url = parseCloudflaredTunnelUrl(combined);
      if (url !== null) {
        settled = true;
        cleanupListeners();
        resolve(makeTunnelHandle(url, child));
        return;
      }
      tail = combined.slice(-ROLLING_TAIL_CHARS);
    };

    const onError = (err: Error): void => fail(formatSpawnError(bin, err));
    const onExit = (code: number | null, signal: NodeJS.Signals | null): void =>
      fail(
        new Error(
          `cloudflared exited before publishing a tunnel URL (code=${code ?? "null"}, signal=${signal ?? "null"})`,
        ),
      );

    const timer = setTimeout(
      () => fail(new Error(`timed out after ${timeoutMs}ms waiting for cloudflared tunnel URL`)),
      timeoutMs,
    );

    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.once("error", onError);
    child.once("exit", onExit);
  });
}
