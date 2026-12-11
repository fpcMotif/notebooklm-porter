/**
 * Sync ledger (design §9): per-notebook record of which external items are
 * already synced, keyed by a stable ingest-unit id (for example a thread's
 * `<site>:<nativeId>`, a playlist's `<site>:<playlistId>:toc`, or a shared
 * `youtube:<videoId>`). Enables idempotent re-import (skip what's already
 * there), staleness diffing (detect a thread whose content changed since last
 * sync), and cross-import dedup (a video reachable via two captures syncs
 * once).
 *
 * Reducers below are pure — no storage access — so the classification and
 * update logic is fully unit-testable without mocking `browser.storage`.
 */
import { Effect } from 'effect'
import { notebookTargetKey, type NotebookTarget } from '../accounts/ownership'
import type { StorageError } from '../fx/errors'
import { kvSlot } from '../fx/kv-slot'
import { Kv } from '../fx/services'

export interface LedgerEntry {
  contentHash: string
  lastSynced: string
}

export type Ledger = Record<string, Record<string, LedgerEntry>>

export interface LedgerDoc {
  id: string
  contentHash: string
}

export interface DiffResult {
  /** Not present in the ledger for this notebook at all. */
  fresh: string[]
  /** Present, but the stored contentHash differs — stale, needs re-sync. */
  changed: string[]
  /** Present with a matching contentHash — already synced, skip. */
  unchanged: string[]
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function isLedgerEntry(value: unknown): value is LedgerEntry {
  return (
    isPlainRecord(value) &&
    Object.hasOwn(value, 'contentHash') &&
    typeof value.contentHash === 'string' &&
    Object.hasOwn(value, 'lastSynced') &&
    typeof value.lastSynced === 'string'
  )
}

function isNotebookLedger(value: unknown): value is Record<string, LedgerEntry> {
  return isPlainRecord(value) && Object.values(value).every(isLedgerEntry)
}

export function isLedger(value: unknown): value is Ledger {
  return isPlainRecord(value) && Object.values(value).every(isNotebookLedger)
}

function decodeLedger(value: unknown): Ledger | undefined {
  if (!isLedger(value)) return undefined
  const ledger: Ledger = {}
  for (const [targetKey, notebook] of Object.entries(value)) {
    const entries: Record<string, LedgerEntry> = {}
    for (const [unitId, entry] of Object.entries(notebook)) {
      entries[unitId] = { contentHash: entry.contentHash, lastSynced: entry.lastSynced }
    }
    ledger[targetKey] = entries
  }
  return ledger
}

/**
 * Classifies each doc against what's already recorded for `target`.
 * Order of the input `docs` is preserved within each bucket.
 */
export function diffAgainstLedger(
  ledger: Ledger,
  target: NotebookTarget,
  docs: LedgerDoc[],
): DiffResult {
  const notebook = ledger[notebookTargetKey(target)]
  const fresh: string[] = []
  const changed: string[] = []
  const unchanged: string[] = []

  for (const doc of docs) {
    const entry = notebook?.[doc.id]
    if (!entry) {
      fresh.push(doc.id)
    } else if (entry.contentHash !== doc.contentHash) {
      changed.push(doc.id)
    } else {
      unchanged.push(doc.id)
    }
  }

  return { fresh, changed, unchanged }
}

/** Whether one unit's contentHash is already receipted for the target. */
export function isUnitSynced(
  ledger: Ledger,
  target: NotebookTarget,
  unit: { id: string; contentHash: string },
): boolean {
  return diffAgainstLedger(ledger, target, [unit]).unchanged.length > 0
}

/**
 * Splits units into those the notebook still needs (`pending`) and those
 * already receipted unchanged (`synced`). `changed` counts the pending
 * units the ledger knows under a different contentHash — re-sends, not
 * new sources — so callers can log the distinction without re-deriving it.
 */
export function partitionSynced<T extends { id: string; contentHash: string }>(
  ledger: Ledger,
  target: NotebookTarget,
  units: readonly T[],
): { pending: T[]; synced: T[]; changed: number } {
  const diff = diffAgainstLedger(
    ledger,
    target,
    units.map((unit) => ({ id: unit.id, contentHash: unit.contentHash })),
  )
  const syncedIds = new Set(diff.unchanged)
  const pending: T[] = []
  const synced: T[] = []

  for (const unit of units) {
    if (syncedIds.has(unit.id)) synced.push(unit)
    else pending.push(unit)
  }

  return { pending, synced, changed: diff.changed.length }
}

export interface SyncedEntry {
  id: string
  contentHash: string
  now: string
}

/**
 * Returns a NEW ledger with `entries` upserted under `target`. Never
 * mutates the input ledger (or its nested notebook record) — callers may
 * hold onto the old reference (e.g. for a diff-before/after comparison).
 */
export function recordSynced(
  ledger: Ledger,
  target: NotebookTarget,
  entries: SyncedEntry[],
): Ledger {
  const key = notebookTargetKey(target)
  const existingNotebook = ledger[key] ?? {}
  const nextNotebook = { ...existingNotebook }

  for (const entry of entries) {
    nextNotebook[entry.id] = { contentHash: entry.contentHash, lastSynced: entry.now }
  }

  return { ...ledger, [key]: nextNotebook }
}

/**
 * Deterministic, non-cryptographic hash (FNV-1a, 32-bit) rendered as an
 * 8-char hex string. Used only for change detection, never for security —
 * collisions are acceptable at this scale but should be vanishingly rare
 * for the thread/playlist-length markdown bodies this hashes.
 */
export function contentHash(markdown: string): string {
  let hash = 0x811c9dc5

  for (let i = 0; i < markdown.length; i++) {
    hash ^= markdown.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }

  return (hash >>> 0).toString(16).padStart(8, '0')
}

export const LEDGER_STORAGE_KEY = 'porter/ledger/v2'

/** Thin `Kv` wrapper — logic lives in the pure reducers above. */
const ledgerSlot = kvSlot<Ledger>(LEDGER_STORAGE_KEY, () => ({}), decodeLedger)

export function loadLedger(): Effect.Effect<Ledger, StorageError, Kv> {
  return ledgerSlot.load()
}

export function saveLedger(ledger: Ledger): Effect.Effect<void, StorageError, Kv> {
  return ledgerSlot.save(ledger)
}
