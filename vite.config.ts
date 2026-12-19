// vp migrate: merged .oxlintrc.json (ebc4ba9ce26794b44b56959ef8844901).
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { configDefaults, defineConfig } from "vite-plus";

export default defineConfig({
  resolve: {
    alias: {
      "@ossclip/scenes/geometry": resolve(__dirname, "packages/scenes/src/geometry.ts"),
    },
  },
  staged: {
    "*": "vp check --fix",
  },
  lint: {
    plugins: ["typescript", "react", "import", "vitest", "unicorn"],
    categories: {
      correctness: "warn",
      suspicious: "warn",
      perf: "warn",
    },
    ignorePatterns: [
      "node_modules/**",
      "dist/**",
      "apps/cli/editor-dist/**",
      "apps/editor/test-results/**",
      "apps/editor/playwright-report/**",
      "fixtures/**",
      ".ossclip/**",
      ".agents/**",
    ],
    options: {
      typeAware: true,
      typeCheck: false,
    },
    jsPlugins: [
      {
        name: "vite-plus",
        specifier: "vite-plus/oxlint-plugin",
      },
    ],
    rules: {
      "vite-plus/prefer-vite-plus-imports": "error",
    },
  },
  test: {
    // Vitest v4 compatibility: preserve mock call history.
    // Remove after tests no longer rely on calls from setup or earlier tests.
    // https://viteplus.dev/guide/vitest-v5#remove-unneeded-compatibility-settings
    // https://vitest.dev/guide/migration/#clearmocks-is-enabled-by-default
    clearMocks: false,
    // Exclude Playwright e2e specs and gitignored docs/local scratch scripts.
    exclude: [...configDefaults.exclude, "apps/editor/e2e/**", "docs/local/**"],
    // Force telemetry off and pin recents dir to a tmp path during tests.
    env: {
      OSSCLIP_TELEMETRY: "0",
      OSSCLIP_RECENTS_DIR: join(tmpdir(), "ossclip-test-recents-env"),
    },
    testTimeout: 15_000,
  },
  fmt: {
    semi: true,
    singleQuote: false,
    tabWidth: 2,
    trailingComma: "all",
    printWidth: 100,
    sortPackageJson: false,
    ignorePatterns: [
      "node_modules/",
      "dist/",
      "apps/cli/editor-dist/",
      "apps/editor/test-results/",
      "apps/editor/playwright-report/",
      ".ossclip/",
      ".agents/",
      "fixtures/",
      "docs/assets/",
      "docs/local/",
      "docs/verification/",
      "bun.lock",
      "*.min.js",
      "*.min.css",
    ],
  },
});
