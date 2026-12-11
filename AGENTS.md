# AGENTS.md

NotebookLM Porter — Chrome MV3 extension (WXT + Preact + Effect).

- Package manager: `bun` (never `npm`/`npx`). Run `bun run check` before finishing.
- Keep business logic in `src/core/**` and entrypoints thin glue.
- Don't commit or push unless asked; branch off `main` for feature work.
- Comment only non-obvious constraints.

## External & Domain Constraints

- **Google `authuser` slots are positional**: Google reassigns `?authuser=N` on sign-out. Observed account email is the identity; asynchronous NotebookLM commands must carry and authenticate an immutable `NotebookLmAccountBinding` / `NotebookTarget` rather than reading mutable selection.
- **NotebookLM is append-only with no idempotency keys**: ambiguous post-mutation failures must stay `uncertain` (never auto-retry or auto-fallback to Tier B). `CCqFvf` create is non-idempotent with eventual visibility; `tGMBJ` delete is server-idempotent; `FLmJqe` refresh is not auto-retried.
- **MV3 CORS & auth**: content scripts inherit page origin and cannot bypass CORS even with `host_permissions` — URL-mode captures and NotebookLM `batchexecute` RPCs (`credentials: 'include'` + scraped `SNlM0e` CSRF) must run in the background service worker.
- **Platform fragility & safety**:
  - Never guess or ship unverified Tier B NotebookLM DOM selectors without live authenticated testing.
  - Preserve native YouTube URL ingestion for video grounding; never flatten videos to text.
  - YouTube `timedtext` may return empty HTTP 200 from datacenter IPs (treat as no transcript, never fail capture).
  - X `TweetDetail` `queryId` rotates — observe passively only; keep DOM extraction as the monotonic floor.
  - Destructive auto-dedupe requires validated YouTube video identity only (never title or generic URL).
  - Drive `appProperties` are OAuth-client-private and capped at 124 UTF-8 bytes; stay within `drive.file` and never overwrite unproven legacy files.
  - Keep debug logs content-free (counts/kinds/ids only; never captured text, notebook titles, emails, or signed URLs).
  - Local-first by default; no hidden remote ingest without explicit user action; keep permissions minimal (no `<all_urls>`, `accounts.google.com`, `debugger`, or `externally_connectable`).
