import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.VITEST ??= "true";
process.env.CLIPYK_TELEMETRY ??= "0";
process.env.CLIPYK_RECENTS_DIR ??= join(tmpdir(), "clipyk-test-recents-env");
