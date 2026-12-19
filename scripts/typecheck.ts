import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

const WORKSPACES = [
  "packages/core",
  "packages/scenes",
  "packages/renderer",
  "apps/cli",
  "apps/editor",
];

const tscEntry = resolve("node_modules/typescript/bin/tsc");
const cacheDir = resolve(".tsbuildinfo");
mkdirSync(cacheDir, { recursive: true });

const codes = await Promise.all(
  WORKSPACES.map(
    (pkg) =>
      new Promise<number>((res) => {
        const buildInfoFile = join(cacheDir, `${pkg.replaceAll("/", "-")}.tsbuildinfo`);
        const child = spawn(
          process.execPath,
          [
            tscEntry,
            "-p",
            `${pkg}/tsconfig.json`,
            "--noEmit",
            "--incremental",
            "--tsBuildInfoFile",
            buildInfoFile,
          ],
          {
            stdio: "inherit",
          },
        );
        child.on("exit", (code) => res(code ?? 1));
      }),
  ),
);

if (codes.some((code) => code !== 0)) {
  process.exit(1);
}
