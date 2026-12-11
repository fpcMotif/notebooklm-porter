import { Effect } from 'effect'
import type { StorageError } from '../fx/errors'
import { kvSlot } from '../fx/kv-slot'
import { Kv } from '../fx/services'
import type { NotebookMeta } from '../notebooks/model'

export interface NotebookCacheEntry {
  email: string
  notebooks: NotebookMeta[]
  refreshedAt: string
}

export interface NotebookCache {
  version: 1
  entries: Record<string, NotebookCacheEntry>
}

export const NOTEBOOK_CACHE_STORAGE_KEY = 'porter/notebooks-cache/v1'

export function emptyNotebookCache(): NotebookCache {
  return { version: 1, entries: {} }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function isCacheEntry(value: unknown): value is NotebookCacheEntry {
  return (
    isPlainRecord(value) &&
    Object.hasOwn(value, 'email') &&
    typeof value.email === 'string' &&
    value.email.trim() !== '' &&
    Object.hasOwn(value, 'refreshedAt') &&
    typeof value.refreshedAt === 'string' &&
    Object.hasOwn(value, 'notebooks') &&
    Array.isArray(value.notebooks) &&
    value.notebooks.every(
      (notebook) =>
        isPlainRecord(notebook) &&
        Object.hasOwn(notebook, 'id') &&
        typeof notebook.id === 'string' &&
        Object.hasOwn(notebook, 'title') &&
        typeof notebook.title === 'string',
    )
  )
}

export function isNotebookCache(value: unknown): value is NotebookCache {
  return (
    isPlainRecord(value) &&
    Object.hasOwn(value, 'version') &&
    value.version === 1 &&
    Object.hasOwn(value, 'entries') &&
    isPlainRecord(value.entries) &&
    Object.values(value.entries).every(isCacheEntry)
  )
}

function decodeNotebookCache(value: unknown): NotebookCache | undefined {
  if (!isNotebookCache(value)) return undefined
  const entries: Record<string, NotebookCacheEntry> = {}
  for (const [key, entry] of Object.entries(value.entries)) {
    entries[key] = {
      email: entry.email,
      refreshedAt: entry.refreshedAt,
      notebooks: entry.notebooks.map(({ id, title }) => ({ id, title })),
    }
  }
  return { version: 1, entries }
}

function entryKey(authuser: number): string {
  return String(authuser)
}

/** Returns browse data only when the freshly observed account email agrees. */
export function readCachedNotebooks(
  cache: NotebookCache,
  authuser: number,
  email: string,
): NotebookMeta[] | undefined {
  if (email.trim() === '') return undefined
  const entry = cache.entries[entryKey(authuser)]
  if (entry === undefined || entry.email.trim() === '' || entry.email !== email) return undefined
  return entry.notebooks.map(({ id, title }) => ({ id, title }))
}

/** Replaces one slot atomically while preserving cache entries for other accounts. */
export function cacheNotebooks(
  cache: NotebookCache,
  input: {
    authuser: number
    email: string
    notebooks: readonly NotebookMeta[]
    refreshedAt: string
  },
): NotebookCache {
  return {
    ...cache,
    entries: {
      ...cache.entries,
      [entryKey(input.authuser)]: {
        email: input.email,
        notebooks: input.notebooks.map((notebook) => ({ ...notebook })),
        refreshedAt: input.refreshedAt,
      },
    },
  }
}

const notebookCacheSlot = kvSlot<NotebookCache>(
  NOTEBOOK_CACHE_STORAGE_KEY,
  emptyNotebookCache,
  decodeNotebookCache,
)

export function loadNotebookCache(): Effect.Effect<NotebookCache, StorageError, Kv> {
  return notebookCacheSlot.load()
}

export function saveNotebookCache(cache: NotebookCache): Effect.Effect<void, StorageError, Kv> {
  return notebookCacheSlot.save(cache)
}
