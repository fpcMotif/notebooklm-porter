# React Doctor triage

Baseline: `bunx react-doctor@latest --verbose --json`

- Date: 2026-07-26
- React Doctor: 0.9.1
- Result: 151 warnings across 43 files; score 46
- Errors: 0

React Doctor detected Preact. Several rules still applied React syntax or missed
WXT, Convex, and Effect conventions.

## Decision

| Disposition | Count | Action |
| --- | ---: | --- |
| Fixed | 10 | Small, behavior-preserving fixes |
| Defer | 1 | Needs a focused component split |
| No fix | 140 | False positive, intentional semantics, or no material impact |

### Fixed

- `no-loading-flag-reset-outside-finally` (1): `DebugPanel` can stay busy if
  `runPromise` rejects.
- `preact-prefer-oninput` (3): text fields use Preact's blur-only `onChange`.
- Accessibility (6): four selects and two text fields lack names independent of
  surrounding layout or placeholder text.

### Defer

- `no-giant-component` (1): `App` is large. Splitting it changes ownership
  boundaries. Do that in a focused architecture PR.

### No fix

- `no-unknown-property` (91): 89 valid Preact `class` props and two valid Preact
  `for` props.
- `unused-file` (18): the files are imported, or loaded by WXT/Convex naming
  conventions.
- `insecure-crypto-risk` (12): generated, ignored `.output` bundles, including
  ignored local worktrees. No source finding.
- Existing label findings (3): Preact `for` correctly links the two settings
  labels. The linked Drive input was also reported as unnamed.
- `no-create-object-url-without-revoke` (2): both URLs are released by
  `Effect.acquireUseRelease`.
- `no-json-parse-stringify-clone` (2): production use intentionally coerces
  debug data to JSON-safe values; the other use is a small test snapshot.
- Performance hints (12): tiny fixed lists or readable single-purpose
  pipelines. No measured hot-path problem.

## Verification

- Full React Doctor scan: 141 warnings, down 10; score 47, up from 46.
- Changed-scope React Doctor scan against `main`: no issues.
- `bun run check`: passed; 73 files and 888 tests passed; production build
  passed. Oxlint kept one existing warning for Convex's `_id` field.

## Full inventory

Locations are from the baseline report.

### Bugs

- `no-loading-flag-reset-outside-finally`:
  `src/components/DebugPanel.tsx:55`
- `preact-prefer-oninput`: `src/components/NotebookPicker.tsx:112`;
  `src/entrypoints/popup/App.tsx:302,325`
- `no-unknown-property`:
  - `src/components/AccountPicker.tsx:20,23,37`
  - `src/components/CaptureButton.tsx:23,25,40,48,50`
  - `src/components/ConsolePanel.tsx:37,42,43,44,49,52,54,70,84,87,88,97,107,108,109,115,116,117,121,132`
  - `src/components/DebugPanel.tsx:94,99,100,101,104,112,119,124,127,129,132,138,149,154,157,161,163,164,167,168,171,173,176,180`
  - `src/components/DocList.tsx:37,47,48,49,55,62,65,79,92`
  - `src/components/NotebookPicker.tsx:74,76,92,101,106,109,116,128,136,152,163,170,176,183`
  - `src/entrypoints/popup/App.tsx:212,213,224,291,292,293,294,294,300,304,305,308,316,316,322,327`

### Accessibility

- `control-has-associated-label`:
  - Fix: `src/components/AccountPicker.tsx:22`;
    `src/components/ConsolePanel.tsx:53`;
    `src/components/DebugPanel.tsx:137`;
    `src/components/NotebookPicker.tsx:75`
  - No fix: `src/entrypoints/popup/App.tsx:297`
- `no-placeholder-only-field`: `src/components/DebugPanel.tsx:130`;
  `src/components/NotebookPicker.tsx:107`
- `label-has-associated-control`: `src/entrypoints/popup/App.tsx:294,316`

### Security

- `insecure-crypto-risk`:
  - `.output/chrome-mv3/background.js:6`
  - `.output/chrome-mv3/chunks/popup-D2je8TlB.js:1`
  - `.claude/worktrees/wf_7ad87ec7-c92-{1..5}/.output/chrome-mv3/`:
    each generated background and popup bundle

### Performance

- `no-create-object-url-without-revoke`:
  `src/core/ingest/export.ts:69`; `src/core/ingest/vault.ts:77`
- `no-json-parse-stringify-clone`: `src/core/debug.ts:104`;
  `src/core/store/ledger.test.ts:174`
- `js-cache-property-access`: `src/core/queue/drain.ts:245,252,301,318`
- `js-combine-iterations`: `src/core/adapters/x/graphql.ts:136`;
  `src/core/ingest/sources/diagnose.ts:73`; `src/core/queue/queue.ts:339`;
  `src/core/watch/watch.ts:114`
- `js-set-map-lookups`: `src/core/messaging.ts:142`;
  `src/core/queue/store.ts:119`; `src/core/settings.ts:69`;
  `src/core/storage-lanes.ts:32`

### Maintainability

- `no-giant-component`: `src/entrypoints/popup/App.tsx:25`
- `unused-file`: `convex/{kv,profiles,schema}.ts`;
  `src/components/{AccountPicker,CaptureButton,ConsolePanel,DebugPanel,DocList,NotebookPicker}.tsx`;
  `src/core/fx/runtime-popup.ts`;
  `src/entrypoints/{notebooklm,x-tee,x}.content.ts`;
  `src/entrypoints/popup/{App,main}.tsx`;
  `src/entrypoints/popup/{useAction,useNotebookWorkspace,usePopupRefresh}.ts`
