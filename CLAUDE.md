# CLAUDE.md

Start with [`AGENTS.md`](./AGENTS.md) — it holds the repo commands, the `ve` AI video editing workflow, and the change-impact/sync matrix.

## Using clipyk vs. contributing to this repo

- **Producing or editing a video:** Do not work from a monorepo clone. Use the published CLI and follow [`docs/site/llms.txt`](./docs/site/llms.txt) (live at `https://itsyasirkhandev.github.io/clipyk/llms.txt`):
  ```sh
  npm install -g clipyk && clipyk setup && clipyk doctor && clipyk skills -y
  ```
- **Modifying clipyk itself:** Requires Bun `>= 1.5`. Follow the commands and sync matrix in [`AGENTS.md`](./AGENTS.md). External scripts install `@clipyk-cli/*`; the monorepo workspace uses `@clipyk/*`.
