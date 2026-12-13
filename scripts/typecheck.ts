import { spawn } from "node:child_process";
import { resolve } from "node:path";

const WORKSPACES = [
  "packages/core",
  "packages/scenes",
  "packages/renderer",
  "apps/cli",
  "apps/editor",
];

const tscEntry = resolve("node_modules/typescript/bin/tsc");

const codes = await Promise.all(
  WORKSPACES.map(
    (pkg) =>
      new Promise<number>((res) => {
        const child = spawn(
          process.execPath,
          [tscEntry, "-p", `${pkg}/tsconfig.json`, "--noEmit"],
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
