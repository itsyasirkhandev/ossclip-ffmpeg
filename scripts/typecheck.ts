import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

const PROJECTS: ReadonlyArray<{ name: string; tsconfig: string }> = [
  { name: "packages-core", tsconfig: "packages/core/tsconfig.json" },
  { name: "packages-scenes", tsconfig: "packages/scenes/tsconfig.json" },
  { name: "packages-renderer", tsconfig: "packages/renderer/tsconfig.json" },
  { name: "apps-cli", tsconfig: "apps/cli/tsconfig.json" },
  { name: "apps-editor", tsconfig: "apps/editor/tsconfig.json" },
  { name: "scripts", tsconfig: "tsconfig.scripts.json" },
];

const tscEntry = resolve("node_modules/typescript/bin/tsc");
const cacheDir = resolve(".tsbuildinfo");
mkdirSync(cacheDir, { recursive: true });

const codes = await Promise.all(
  PROJECTS.map(
    ({ name, tsconfig }) =>
      new Promise<number>((res) => {
        const buildInfoFile = join(cacheDir, `${name}.tsbuildinfo`);
        const child = spawn(
          process.execPath,
          [
            tscEntry,
            "-p",
            tsconfig,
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
