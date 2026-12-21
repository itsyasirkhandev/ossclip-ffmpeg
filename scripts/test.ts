import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

const child = spawn(process.execPath, ["test", "--parallel", ...process.argv.slice(2)], {
  stdio: "inherit",
  env: {
    CLIPYK_TELEMETRY: "0",
    CLIPYK_RECENTS_DIR: join(tmpdir(), "clipyk-test-recents-env"),
    VITEST: "true",
    ...process.env,
  },
});

child.on("exit", (code) => {
  process.exit(code ?? 1);
});
