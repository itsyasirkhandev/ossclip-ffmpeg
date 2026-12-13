#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

echo "▸ Setting up ossclip-ffmpeg in: $REPO_ROOT"

# 1. Install dependencies safely.
#    In environments where Node.js < 20 is on PATH, `vp config` (prepare script)
#    fails on `node:util` `styleText`. Fall back to `--ignore-scripts` so bun
#    installs all workspace dependencies cleanly.
NODE_MAJOR=0
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
fi

if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "▸ Node v${NODE_MAJOR} detected (< 20) — installing with bun install --ignore-scripts"
  bun install --ignore-scripts
else
  bun install || {
    echo "▸ bun install prepare script failed — retrying with --ignore-scripts"
    bun install --ignore-scripts
  }
fi

# 2. Install convenient `ve` and `ossclip` wrappers in ~/.local/bin so the CLI
#    can be invoked directly from any working directory.
BIN_DIR="${HOME}/.local/bin"
if mkdir -p "$BIN_DIR" 2>/dev/null; then
  for cmd in ve ossclip osscliper; do
    cat > "${BIN_DIR}/${cmd}" <<EOF
#!/usr/bin/env bash
exec bun --bun "${REPO_ROOT}/apps/cli/src/index.ts" "\$@"
EOF
    chmod +x "${BIN_DIR}/${cmd}"
  done
  echo "▸ Installed CLI wrappers in ${BIN_DIR}: ve, ossclip, osscliper"
  case ":${PATH}:" in
    *":${BIN_DIR}:"*) ;;
    *) echo "  ↳ Note: add ${BIN_DIR} to PATH or invoke ${BIN_DIR}/ve (or bun --bun ${REPO_ROOT}/apps/cli/src/index.ts)" ;;
  esac
fi

# 3. Run doctor to report available media/transcription/LLM tools (non-fatal
#    because AI-agent workflows run with --no-llm and --no-open-editor).
echo "▸ Running ve doctor..."
bun --bun "${REPO_ROOT}/apps/cli/src/index.ts" doctor || true

echo "▸ Setup complete. Quick check: bun --bun ${REPO_ROOT}/apps/cli/src/index.ts --version"
