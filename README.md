# NotebookLM Porter

Chrome MV3 extension (WXT + Preact + Effect) that ports YouTube playlists and videos,
web threads (X/Twitter, Hacker News, Reddit), and context-menu web captures into Google
NotebookLM as clean, structured Markdown sources.

Includes local-first storage, an idempotent sync ledger, a durable alarm-driven sync
queue, optional auto-resync watches, Source Console duplicate/retry management, Google
Drive backup, Obsidian vault export, and optional Convex sync.

## Develop

```bash
bun install
bun run dev        # WXT dev server
bun run check      # fmt + oxlint --deny-warnings + tsgo + vitest + build
```

## Disclaimer

Uses NotebookLM's unofficial internal endpoints, which may break when Google reships.
Local Markdown/vault export is the durable fallback.
