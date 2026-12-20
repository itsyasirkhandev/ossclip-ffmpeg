import { spawn } from "node:child_process";

const PROJECTS: ReadonlyArray<string> = [
  "packages/core/tsconfig.json",
  "packages/scenes/tsconfig.json",
  "packages/renderer/tsconfig.json",
  "apps/cli/tsconfig.json",
  "apps/editor/tsconfig.json",
  "tsconfig.scripts.json",
];

const codes = await Promise.all(
  PROJECTS.map(
    (tsconfig) =>
      new Promise<number>((res) => {
        const child = spawn(process.execPath, ["check", "--no-script", "-p", tsconfig], {
          stdio: "inherit",
        });
        child.on("exit", (code) => res(code ?? 1));
      }),
  ),
);

if (codes.some((code) => code !== 0)) {
  process.exit(1);
}
