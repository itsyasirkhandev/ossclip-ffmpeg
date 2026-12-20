import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { loadEnvFiles } from "../src/env";

const KEYS = ["CLIPYK_TEST_A", "CLIPYK_TEST_B", "GEMINI_API_KEY", "CLIPYK_ENV_FILE", "HOME"];
const saved = new Map<string, string | undefined>();
for (const k of KEYS) saved.set(k, process.env[k]);

// Point `~` at an empty temp dir: `loadEnvFiles` legitimately reads
// `~/.clipyk/.env` (source 3 in its order), so on a machine where that file
// EXISTS the path-list assertions below would grow an extra entry — which is
// how this suite first broke, the day a real key landed there (2026-08-27,
// the Postiz E2E). `os.homedir()` re-reads $HOME per call on POSIX.
beforeEach(() => {
  process.env.HOME = mkdtempSync(join(tmpdir(), "clipyk-home-"));
});

afterEach(() => {
  for (const k of KEYS) {
    const v = saved.get(k);
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const dirWithEnv = (body: string): string => {
  const dir = mkdtempSync(join(tmpdir(), "clipyk-env-"));
  writeFileSync(join(dir, ".env"), body);
  return dir;
};

describe("loadEnvFiles (R16 §77)", () => {
  it("reads KEY=value from <cwd>/.env", () => {
    delete process.env.CLIPYK_TEST_A;
    const dir = dirWithEnv("CLIPYK_TEST_A=from-file\n");
    expect(loadEnvFiles(dir)).toEqual([join(dir, ".env")]);
    expect(process.env.CLIPYK_TEST_A).toBe("from-file");
  });

  it("a real environment variable WINS over the file", () => {
    // `GEMINI_API_KEY=… clipyk produce` must not be overridden by a stale
    // .env sitting in the repo the command happened to run from.
    process.env.CLIPYK_TEST_A = "from-shell";
    const dir = dirWithEnv("CLIPYK_TEST_A=from-file\n");
    loadEnvFiles(dir);
    expect(process.env.CLIPYK_TEST_A).toBe("from-shell");
  });

  it("an EMPTY environment variable does not block the file", () => {
    process.env.CLIPYK_TEST_A = "";
    const dir = dirWithEnv("CLIPYK_TEST_A=from-file\n");
    loadEnvFiles(dir);
    expect(process.env.CLIPYK_TEST_A).toBe("from-file");
  });

  it("skips comments and blanks, strips `export` and quotes", () => {
    delete process.env.CLIPYK_TEST_A;
    delete process.env.CLIPYK_TEST_B;
    const dir = dirWithEnv(
      ["# a comment", "", "export CLIPYK_TEST_A=plain", 'CLIPYK_TEST_B="quoted value"'].join(
        "\n",
      ),
    );
    loadEnvFiles(dir);
    expect(process.env.CLIPYK_TEST_A).toBe("plain");
    expect(process.env.CLIPYK_TEST_B).toBe("quoted value");
  });

  it("a value containing '=' survives", () => {
    delete process.env.CLIPYK_TEST_A;
    const dir = dirWithEnv("CLIPYK_TEST_A=a=b=c\n");
    loadEnvFiles(dir);
    expect(process.env.CLIPYK_TEST_A).toBe("a=b=c");
  });

  it("walks UP to find a repo-root .env", () => {
    // `pnpm --filter clipyk exec …` runs with the cwd at apps/cli, so a
    // repo-root .env is invisible without this — which is exactly how the
    // first §77 run still failed with 'GEMINI_API_KEY is not set'.
    delete process.env.CLIPYK_TEST_A;
    const root = dirWithEnv("CLIPYK_TEST_A=from-root\n");
    const nested = join(root, "apps", "cli");
    mkdirSync(nested, { recursive: true });
    expect(loadEnvFiles(nested)).toEqual([join(root, ".env")]);
    expect(process.env.CLIPYK_TEST_A).toBe("from-root");
  });

  it("the NEAREST .env wins over one further up", () => {
    delete process.env.CLIPYK_TEST_A;
    const root = dirWithEnv("CLIPYK_TEST_A=from-root\n");
    const nested = join(root, "apps", "cli");
    mkdirSync(nested, { recursive: true });
    writeFileSync(join(nested, ".env"), "CLIPYK_TEST_A=from-nested\n");
    loadEnvFiles(nested);
    expect(process.env.CLIPYK_TEST_A).toBe("from-nested");
  });

  it("a missing file is not an error", () => {
    const dir = mkdtempSync(join(tmpdir(), "clipyk-env-"));
    expect(() => loadEnvFiles(dir)).not.toThrow();
  });

  it("CLIPYK_ENV_FILE is read first", () => {
    delete process.env.CLIPYK_TEST_A;
    const explicit = dirWithEnv("CLIPYK_TEST_A=explicit\n");
    const cwd = dirWithEnv("CLIPYK_TEST_A=cwd\n");
    process.env.CLIPYK_ENV_FILE = join(explicit, ".env");
    loadEnvFiles(cwd);
    expect(process.env.CLIPYK_TEST_A).toBe("explicit");
  });
});
