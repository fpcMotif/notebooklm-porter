# Resilient NotebookLM account discovery

## Problem Statement

I'm signed into several Google accounts in this Chrome profile. Two of them work fine in
the extension — the debug ring shows healthy sessions and notebook catalogs for
`authuser` 1 (42 notebooks) and `authuser` 2 (23 notebooks). But the account I actually
want to port into never appears in the account picker, and when I press **Find accounts**
the popup answers with:

> Network request to https://notebooklm.google.com/?authuser=3 failed

That message is useless to me in three separate ways:

1. **It throws away work that succeeded.** One unreachable slot means the whole refresh
   fails, so the accounts the scan had already confirmed are never saved. A first-run
   profile is left with an empty picker and a network error; an established profile keeps
   whatever stale list it had, with no indication which part of the scan actually ran.
2. **It can't find an account that isn't first in line.** The scan stops the moment a slot
   doesn't answer as signed-in, so an account sitting above a gap is invisible no matter
   how many times I press the button.
3. **It doesn't tell me what to do.** I can't act on a URL. And since URLs are now
   query-redacted before they reach the UI (`displayUrl`, deliberately, so `f.sid` never
   leaks), today's build would render the same failure as "Network request to
   https://notebooklm.google.com/ failed" — the slot number is gone too.

The likely mechanism: probing a slot that has no session redirects to
`accounts.google.com`, which the extension has no host permission for, so the fetch
rejects instead of returning a signed-out homepage. Whatever the mechanism, an
**authuser probe** that can't be completed is being treated as a fatal error for the
entire scan rather than as one inconclusive observation.

## Solution

Account discovery becomes an *observation of every slot*, independently, and the popup
keeps whatever it managed to observe.

- Each slot resolves to exactly one outcome: a named **NotebookLM account**, a
  conclusively signed-out slot, an occupied-but-unidentifiable slot, or a slot that
  couldn't be reached.
- Gaps no longer end the scan. Every slot up to the maximum is probed, so an account
  above a signed-out or unreachable slot is still found.
- A scan that observed *anything* succeeds. Confirmed accounts are saved, the current
  selection survives if it's still the same identity, and previously-known accounts on
  slots that couldn't be reached are retained rather than silently dropped — a queue job
  or watch bound to that account must not lose its binding because one probe timed out.
- Incompleteness is reported as a **non-blocking notice** next to the picker ("3 accounts
  found. Slot 3 unreachable…"), not as an error. The blocking error is reserved for a scan
  that confirmed nothing at all, and it names the slot and the reason instead of a URL.

## User Stories

1. As a porter user with several Google accounts, I want a refresh to keep every account it
   confirmed, so one unreachable slot doesn't cost me the whole account list.
2. As a porter user, I want an account signed in above a signed-out slot to be found, so I
   can port into it without re-ordering my Google sign-ins.
3. As a porter user on a fresh profile, I want my first **Find accounts** press to populate
   the picker even if one slot misbehaves, so the extension is usable immediately.
4. As a porter user, I want a partial refresh to read as success, so I don't think the
   extension is broken when it just skipped an empty slot.
5. As a porter user, I want to be told *which* account slot couldn't be reached, so I know
   where to go and sign in.
6. As a porter user, I want that message to tell me what to do next ("open
   notebooklm.google.com and sign in, or ignore this slot if you don't use it"), rather
   than quoting a URL at me.
7. As a porter user, I want the notice to disappear on the next clean refresh, so a stale
   warning never lingers.
8. As a porter user, I want a scan that found no accounts at all and hit an unreachable
   slot to be a real, blocking error, so a genuinely offline browser isn't reported as
   "you have no accounts".
9. As a porter user who is signed out of NotebookLM everywhere, I want "no signed-in
   accounts found — sign in at notebooklm.google.com", not a network error, so the
   remedy is obvious.
10. As a porter user, I want my currently selected account to stay selected across a
    refresh whenever that slot still resolves to the same email, so my notebook selection
    and sticky routing aren't disturbed.
11. As a porter user whose selected account genuinely disappeared, I want the selection to
    fall back to the first confirmed account, so the picker is never pointing at nothing.
12. As a porter user with a queued ingest bound to an account, I want that account to
    survive a refresh in which its slot was unreachable, so the queue keeps a valid
    **NotebookLM account binding**.
13. As a porter user, I want a slot that is conclusively signed out to prune the account
    the extension used to know there, so the picker never offers an account I've signed
    out of.
14. As a porter user, I want a slot that is signed in but whose email can't be read to be
    left out of the picker and mentioned in the notice, instead of appearing as a blank,
    unusable option.
15. As a porter user, I want the refresh to remain bounded in time, so a hanging probe can
    never leave the button spinning forever.
16. As a porter user, I want the refresh button to stay a manual gesture, so the extension
    isn't quietly probing my Google sign-in state in the background.
17. As a porter user, I want no new permission prompt from this fix, so a fix for account
    discovery never costs me access to a Google sign-in origin.
18. As a porter user, I want error and notice text to keep the existing redaction
    guarantees, so no session id ever reaches the popup, its tooltips, or the copyable
    debug log.
19. As a porter user filing a bug, I want the **debug ring** to record one line per slot
    with its outcome, so a maintainer can tell "signed out" from "unreachable" from my
    exported log.
20. As a maintainer, I want per-slot classification to be a pure, unit-tested decision, so
    I can add a new outcome without touching the message router.
21. As a maintainer, I want the merge of a scan into stored settings to be a pure function,
    so retention, pruning, and selection rules are provable without a browser.
22. As a maintainer, I want the whole `porter/accounts-refresh` behaviour — persistence,
    reply shape, notice, blocking error — testable through the existing message seam, so
    one test file describes what the popup will actually receive.
23. As a maintainer, I want the persisted account shape left alone, so the strict settings
    decoder keeps rejecting unknown keys and old profiles keep loading.
24. As a maintainer, I want the "authuser indices are contiguous" assumption removed from
    the code comment and the glossary, so nobody reintroduces the early break.

## Implementation Decisions

### Modules touched

- `src/core/accounts/discover.ts` — the scan and the merge. Both live here; no new file
  and no new port. The module keeps its `Http | DebugLog` requirements.
- `src/core/router.ts` — the `porter/accounts-refresh` handler composes scan → merge →
  `updateSettings`, and decides success vs blocking error.
- `src/core/messaging.ts` — the reply for `porter/accounts-refresh` gains an optional
  `notice`.
- `src/core/notebooks/workspace.ts` — the **notebook workspace** snapshot gains
  `accountNotice`.
- `src/entrypoints/popup/App.tsx` — renders the notice.

### Scan: one outcome per slot, no early break

`discoverAccounts(max = 5)` stops returning `NblmAccount[]` and stops failing on network
trouble. It probes **every** slot `0 … max-1` sequentially (the reason to break early was
the contiguity assumption; without it, sequential probing is retained deliberately — five
polite requests behind a manual button press, no burst) and returns one outcome per slot:

```ts
export type AccountSlotOutcome =
  | { readonly authuser: number; readonly kind: 'account'; readonly email: string }
  | { readonly authuser: number; readonly kind: 'signed-out' }
  | { readonly authuser: number; readonly kind: 'unidentified' }
  | {
      readonly authuser: number
      readonly kind: 'unreachable'
      readonly reason: 'network' | 'http-status' | 'timeout'
      readonly status?: number
    }

export interface AccountScan {
  readonly slots: readonly AccountSlotOutcome[]
}

export function discoverAccounts(max?: number): Effect.Effect<AccountScan, never, Http | DebugLog>
```

- `account` — CSRF token present *and* a non-blank email scraped (`parseNblmHome`).
- `unidentified` — CSRF present, no usable email. Today this becomes `email: ''`, which
  `accountBindingFor` then rejects, i.e. a blank picker row that can't be used. It is now
  excluded from the account list and reported in the notice.
- `signed-out` — a 2xx homepage with no CSRF token. The only *conclusive* negative.
- `unreachable` — `FetchError` (including the existing `withHttpTimeout` conversion) or
  `HttpStatusError`. Deliberately mechanism-agnostic: an unfollowable redirect to a
  host we lack permission for, a 4xx/5xx, and a dead network all land here, because the
  scan cannot tell them apart and must not have to.

Per-slot errors are caught inside the loop; the effect's error channel becomes `never`.
The existing `('accounts', 'probe')` debug entry gains the outcome kind and reason and
stays content-free apart from the email it already records.

### Merge: reconcile, don't replace

```ts
export interface AccountScanReconciliation {
  readonly accounts: readonly NblmAccount[]   // persisted shape, unchanged
  readonly nblmAuthuser: number
  readonly notice?: string
}

export function reconcileAccountScan(
  previous: { readonly accounts: readonly NblmAccount[]; readonly nblmAuthuser: number },
  scan: AccountScan,
): AccountScanReconciliation
```

Rules, in order:

- Every `account` outcome is included, ordered by `authuser`.
- An `unreachable` slot **retains** whatever account `previous` knew there. Inconclusive
  is not the same as absent, and a durable **notebook target** must not lose its account
  because one probe failed.
- `signed-out` and `unidentified` slots **prune** any previously-known account at that
  slot. These are conclusive.
- Selection: keep `previous.nblmAuthuser` when the reconciled list still holds that slot
  with the same email (today's `stillValid` rule, moved here); otherwise the first
  reconciled account's `authuser`; otherwise `0`.
- `notice` is `undefined` only when every slot was conclusive and at least one account was
  found. Otherwise it states the count found and what was skipped, naming slots — e.g.
  `3 accounts found. Slot 3 couldn't be reached — open notebooklm.google.com and sign in, or ignore it if you don't use that account.`

The persisted `NblmAccount` stays `{ authuser, email }`. `decodeAccounts` is strict on
exactly those keys, so scan detail is transient by construction and old profiles keep
decoding.

### Router: `porter/accounts-refresh`

```
scan ← discoverAccounts()
{ accounts, nblmAuthuser, notice } ← reconcileAccountScan(await getSettings(), scan)
```

- **Blocking error** only when `accounts` is empty *and* at least one slot was
  `unreachable`. Settings are left untouched and the reply is
  `{ ok: false, error: 'Couldn't reach NotebookLM for account slot N (network) — check your connection and that you're signed in at notebooklm.google.com' }`. The slot number
  carries the diagnosis, because `displayUrl` strips the query string and every probe URL
  therefore renders identically.
- Otherwise `updateSettings({ accounts, nblmAuthuser })` and reply
  `{ ok: true, accounts, ...(notice ? { notice } : {}) }`. Empty-but-conclusive is a
  success with the notice `No signed-in NotebookLM accounts found — sign in at notebooklm.google.com`.
- `MESSAGE_DOMAINS` for the message is unchanged (`['settings']`); the whole
  read-modify-write stays inside the settings lane.

The optional key is added by conditional spread, never assigned as `undefined`
(`exactOptionalPropertyTypes`).

### Popup surfacing

- `workspace.ts`: snapshot gains `accountNotice: string | undefined`. It is cleared when
  any account operation begins (alongside the existing `error` clearing), set from the
  reply after a discover, and left untouched by unrelated operations. `discoverAccounts()`
  in the controller stops discarding the reply (`Effect.asVoid`) so it can read `notice`;
  the existing generation/staleness guards still gate the patch.
- `App.tsx`: a second `status-text` paragraph under the header, `data-tone="neutral"`,
  `role="status"`, `line-clamp-3`, `title` set to the full text. Neutral tone reuses an
  existing token — no design-system additions. The blocking error paragraph is unchanged
  and the two can appear independently.

### Rejected

- **Adding `accounts.google.com` to `host_permissions`** so the redirect can be followed:
  broadens the extension's reach to a Google sign-in origin, invites store-review
  scrutiny, and buys nothing — an unfollowable redirect is already a perfectly good
  "can't confirm this slot" signal.
- **`redirect: 'manual'` on the probe** to read the 302 directly: makes the fix depend on
  one unverified mechanism. The three-valued outcome covers that mechanism and every other
  one.
- **A new account-discovery port/service**: the existing account-ownership design already
  rejected extra seams here — `Http` has production and test adapters, so a second
  injection point would be hypothetical.
- **Keeping contiguity and only failing soft**: fixes the discarded-work half of the bug
  but leaves an account above a gap permanently invisible.
- **Reusing the single `error` slot for the notice**: a partial refresh that did its job
  would keep reading as a failure.

## Testing Decisions

A good test here states what a caller observes at a seam: given a set of per-slot HTTP
responses, what does the scan report, what gets persisted, and what does the popup
receive. No test should assert probe order, private helpers, or the number of fetches.

**`src/core/accounts/discover.test.ts`** — prior art is already in this file: a fake `Http`
layer keyed off `authuser=(\d+)` returning canned homepage HTML, a `NoopDebugLog`, and a
`TestClock` case for the stalled probe.

- An unreachable middle slot still yields the accounts on both sides of it.
- An account above a signed-out slot is found (the case the old early break lost).
- Every slot unreachable yields no `account` outcomes and no failure.
- A stalled probe classifies as `unreachable`/`timeout` — same `Effect.never` + 21-second
  `TestClock.adjust` shape as the existing test, now asserting an outcome instead of a
  typed failure.
- CSRF present with no scrapeable email classifies as `unidentified`.
- `reconcileAccountScan` as pure table tests: retention across an unreachable slot,
  pruning on signed-out and unidentified, selection preserved on same-email, selection
  fallback to first account, fallback to `0` when empty, notice present exactly when the
  scan was incomplete.

**`src/core/router.test.ts`** — prior art: the `porter/create-notebook` and source-console
describes, which drive `handlePorterMessage` over the existing fake service layers and
assert both the reply and the persisted `Kv` state. Add a
`describe('porter/accounts-refresh')`:

- Partial scan → `ok: true`, confirmed accounts persisted, `notice` present.
- Zero confirmed with an unreachable slot → `ok: false`, error names the slot, settings
  untouched.
- All slots conclusively signed out → `ok: true`, `accounts: []`, sign-in notice.
- Selection preserved when the selected slot still reports the same email; moved when it
  doesn't.

**`src/core/notebooks/workspace.test.ts`** — the notice reaches the snapshot after a
discover and clears when the next account operation starts.

No popup DOM test: entrypoints are exercised by the real extension, not unit tests.
Manual verification is `bun run dev`, two or more signed-in NotebookLM accounts, one
**Find accounts** press with a deliberately signed-out slot in between. `bun run check` is
the gate.

## Out of Scope

- The second failure visible in the same log: `playlist continuation failed` on
  `PL553DCA4DB88B0408`, which flags the capture `truncated: true` even though all 84
  declared videos were captured. Separate issue.
- Multi-account queue routing, sticky routing, and notebook-catalog cache policy. Discovery
  only decides which accounts exist.
- Any account enumeration via `chrome.identity`/OAuth instead of the **authuser probe**.
- Periodic or automatic re-discovery. The refresh stays a manual gesture.
- Changing `displayUrl`'s query-string redaction, or adding host permissions.
- Raising `max` above 5, or making it configurable.

## Further Notes

- Evidence, from the reporter's debug-ring export: healthy `session` + `catalog` entries at
  `authuser` 1 (42 notebooks) and `authuser` 2 (23 notebooks) across 2026-07-27, and the
  failing probe URL naming slot 3. So at least slots 0–2 were occupied and the scan died at
  the terminator. The account the reporter wants (email redacted) is the one that never
  reaches the picker.
- The reported message still contains `?authuser=3`, so it came from a build predating the
  `displayUrl` redaction. On current `main` the same failure renders without the slot,
  which is strictly harder to diagnose — hence the slot-numbered error text above.
- `docs/superpowers/specs/2026-07-15-authenticated-notebooklm-account-design.md` stays
  authoritative for bindings: `authuser` is positional, a blank email is not an account,
  and every durable key carries `authuser` + email + notebook id. This spec only changes
  how the *set* of accounts is observed and merged.
- `CONTEXT.md`'s **authuser probe** entry and the docblock in `discover.ts` both assert
  contiguous indices. Both must be updated in the same change.
