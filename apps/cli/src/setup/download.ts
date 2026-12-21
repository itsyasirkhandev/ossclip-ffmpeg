import { createHash } from "node:crypto";
import {
  createReadStream,
  createWriteStream,
  mkdirSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { dirname } from "node:path";

/**
 * Download with resume + integrity check — the model is a 466 MB file and
 * "my wifi dropped at 91%" must not mean starting over.
 *
 * Writes `<dest>.part`, resumes with a Range header when a partial exists
 * (GitHub and Hugging Face both honor ranges; a server that answers 200
 * instead of 206 restarts cleanly), verifies the hash of the COMPLETE file
 * before renaming into place — a `.part` never becomes a `dest` unverified.
 */

export class PinnedAssetGoneError extends Error {
  constructor(readonly url: string) {
    super(
      `the pinned download is gone upstream (HTTP 404)\n  ${url}\n` +
        "  This is a stale pin in clipyk's manifest, not a problem on your machine.",
    );
    this.name = "PinnedAssetGoneError";
  }
}

export interface DownloadOptions {
  /** hex digest; algorithm chosen by which field is set */
  sha256?: string;
  sha1?: string;
  onProgress?: (doneBytes: number, totalBytes: number | null) => void;
  /** injected in tests */
  fetchImpl?: typeof fetch;
}

function readPartialSize(part: string): number {
  try {
    return statSync(part).size;
  } catch {
    return 0;
  }
}

async function openDownloadResponse(
  fetchImpl: typeof fetch,
  url: string,
  initialOffset: number,
): Promise<{ body: ReadableStream<Uint8Array>; offset: number; total: number | null }> {
  const headers: Record<string, string> =
    initialOffset > 0 ? { Range: `bytes=${initialOffset}-` } : {};
  const res = await fetchImpl(url, { headers, redirect: "follow" });
  let offset = initialOffset;
  if (res.status === 200) {
    offset = 0; // server ignored the range — start over
  } else if (res.status === 404) {
    throw new PinnedAssetGoneError(url);
  } else if (res.status !== 206) {
    throw new Error(`download failed: HTTP ${res.status} for ${url}`);
  }
  if (!res.body) throw new Error(`download failed: empty body for ${url}`);
  const lengthHeader = res.headers.get("content-length");
  const total = lengthHeader ? offset + Number.parseInt(lengthHeader, 10) : null;
  return { body: res.body, offset, total };
}

async function streamBodyToPart(
  body: ReadableStream<Uint8Array>,
  part: string,
  offset: number,
  total: number | null,
  onProgress?: (doneBytes: number, totalBytes: number | null) => void,
): Promise<void> {
  const out = createWriteStream(part, offset > 0 ? { flags: "a" } : {});
  let done = offset;
  const reader = body.getReader();
  try {
    for (;;) {
      const { value, done: finished } = await reader.read();
      if (finished) break;
      if (!value) continue;
      done += value.length;
      if (!out.write(value)) {
        await new Promise<void>((r) => out.once("drain", () => r()));
      }
      onProgress?.(done, total);
    }
  } finally {
    await new Promise<void>((r) => out.end(() => r()));
  }
}

async function verifyPartChecksum(part: string, url: string, opts: DownloadOptions): Promise<void> {
  const algo = opts.sha256 ? "sha256" : opts.sha1 ? "sha1" : null;
  const expected = opts.sha256 ?? opts.sha1;
  if (!algo || !expected) return;
  const actual = await hashFile(part, algo);
  if (actual === expected.toLowerCase()) return;
  // A corrupt partial would resume corrupt forever — a mismatch removes it.
  rmSync(part, { force: true });
  throw new Error(
    `checksum mismatch for ${url}\n  expected ${algo} ${expected}\n  got      ${actual}\n` +
      "The partial download was removed — re-run to try again.",
  );
}

export async function download(
  url: string,
  dest: string,
  opts: DownloadOptions = {},
): Promise<void> {
  const part = `${dest}.part`;
  mkdirSync(dirname(dest), { recursive: true });
  const initialOffset = readPartialSize(part);
  const { body, offset, total } = await openDownloadResponse(
    opts.fetchImpl ?? fetch,
    url,
    initialOffset,
  );
  await streamBodyToPart(body, part, offset, total, opts.onProgress);
  await verifyPartChecksum(part, url, opts);
  renameSync(part, dest);
}

function hashFile(path: string, algo: "sha256" | "sha1"): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash(algo);
    createReadStream(path)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", () => resolve(hash.digest("hex")));
  });
}

function formatProgressText(line: string, tty: boolean, finishLine: boolean): string {
  if (!tty) return `${line}\n`;
  return `\r${line}${finishLine ? "\n" : ""}`;
}

/**
 * Single rewritten stderr line: `▸ ggml-small.en.bin  312/466 MB  67%`.
 * Piped output (CI logs) gets a plain line every 10% instead — `\r` doesn't
 * rewrite in a captured log, it accumulates.
 */
export function progressLine(label: string): (done: number, total: number | null) => void {
  const tty = process.stderr.isTTY;
  const stepPct = tty ? 1 : 10;
  let lastPct = -1;
  let lastMB = -1;
  return (done, total) => {
    const doneMB = Math.round(done / 1e6);
    if (total === null) {
      if (doneMB === lastMB || doneMB % 25 !== 0) return;
      lastMB = doneMB;
      process.stderr.write(formatProgressText(`▸ ${label}  ${doneMB} MB`, tty, false));
      return;
    }
    const pct = Math.floor((done / total) * 100);
    if (pct === lastPct || pct % stepPct !== 0) return;
    lastPct = pct;
    const line = `▸ ${label}  ${doneMB}/${Math.round(total / 1e6)} MB  ${pct}%`;
    process.stderr.write(formatProgressText(line, tty, pct === 100));
  };
}
