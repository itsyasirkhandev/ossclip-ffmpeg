# Working in this repo

## Commands

```sh
pnpm test        # vitest, whole workspace — must be green before anything ships
pnpm typecheck   # tsc --noEmit across every package, in parallel
pnpm build       # builds the editor page the CLI serves from editor-dist/ always run this when you modify the web editor code
pnpm fixture     # generates a synthetic test video
```

## Docs

- `docs/cli-commands.md`: Read whenever running `ossclip` CLI commands to edit, transcribe, analyze, or regenerate video covers.