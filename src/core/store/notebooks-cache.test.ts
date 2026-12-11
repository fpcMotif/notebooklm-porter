import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'
import { kvTest } from '../fx/testing'
import {
  NOTEBOOK_CACHE_STORAGE_KEY,
  cacheNotebooks,
  emptyNotebookCache,
  isNotebookCache,
  loadNotebookCache,
  readCachedNotebooks,
  type NotebookCache,
} from './notebooks-cache'

const first = {
  authuser: 0,
  email: 'first@example.com',
  notebooks: [{ id: 'nb-1', title: 'First notebook' }],
  refreshedAt: '2026-07-11T00:00:00.000Z',
}

describe('notebooks cache', () => {
  it('serves a slot only when its freshly observed email matches', () => {
    const cache = cacheNotebooks(emptyNotebookCache(), first)

    expect(readCachedNotebooks(cache, 0, 'first@example.com')).toEqual(first.notebooks)
    expect(readCachedNotebooks(cache, 0, 'replacement@example.com')).toBeUndefined()
    expect(readCachedNotebooks(cache, 1, 'first@example.com')).toBeUndefined()
  })

  it('replaces only the active slot and does not mutate the prior cache', () => {
    const initial = cacheNotebooks(emptyNotebookCache(), first)
    const next = cacheNotebooks(initial, {
      authuser: 1,
      email: 'second@example.com',
      notebooks: [{ id: 'nb-2', title: 'Second notebook' }],
      refreshedAt: '2026-07-11T01:00:00.000Z',
    })

    expect(readCachedNotebooks(initial, 1, 'second@example.com')).toBeUndefined()
    expect(readCachedNotebooks(next, 0, 'first@example.com')).toEqual(first.notebooks)
    expect(readCachedNotebooks(next, 1, 'second@example.com')).toEqual([
      { id: 'nb-2', title: 'Second notebook' },
    ])
  })

  it('does not expose mutable storage-owned notebook rows to callers', () => {
    const cache = cacheNotebooks(emptyNotebookCache(), first)
    const read = readCachedNotebooks(cache, 0, 'first@example.com')
    const notebook = read?.[0]
    if (notebook === undefined) throw new Error('expected cached notebook')
    notebook.title = 'Mutated by caller'

    expect(readCachedNotebooks(cache, 0, 'first@example.com')).toEqual(first.notebooks)
  })

  it('rejects blank or whitespace-only emails in both validation and reads', () => {
    for (const blank of ['', '   ', '\t']) {
      expect(
        isNotebookCache({
          version: 1,
          entries: {
            0: {
              email: blank,
              notebooks: [{ id: 'nb-1', title: 'First' }],
              refreshedAt: '2026-07-11T00:00:00.000Z',
            },
          },
        }),
      ).toBe(false)

      const unvalidated: NotebookCache = {
        version: 1,
        entries: {
          0: {
            email: blank,
            notebooks: [{ id: 'nb-1', title: 'First' }],
            refreshedAt: '2026-07-11T00:00:00.000Z',
          },
        },
      }
      expect(readCachedNotebooks(unvalidated, 0, blank)).toBeUndefined()
    }
  })

  it('rejects corrupted persisted shapes and non-plain prototypes', () => {
    expect(isNotebookCache({ version: 1, entries: [] })).toBe(false)
    expect(
      isNotebookCache({
        version: 1,
        entries: { 0: { email: 'f@example.com', notebooks: [{ id: 1 }], refreshedAt: 'now' } },
      }),
    ).toBe(false)
    expect(isNotebookCache(Object.create({ version: 1, entries: {} }))).toBe(false)
    expect(
      isNotebookCache({
        version: 1,
        entries: {
          0: Object.create({
            email: 'f@example.com',
            notebooks: [{ id: 'nb-1', title: 'First' }],
            refreshedAt: '2026-07-11T00:00:00.000Z',
          }),
        },
      }),
    ).toBe(false)
  })

  it('clones decoded notebook cache on load instead of returning the stored reference', async () => {
    const stored: NotebookCache = cacheNotebooks(emptyNotebookCache(), first)
    const loaded = await Effect.runPromise(
      loadNotebookCache().pipe(Effect.provide(kvTest({ [NOTEBOOK_CACHE_STORAGE_KEY]: stored }))),
    )

    expect(loaded).toEqual(stored)
    expect(loaded).not.toBe(stored)
    expect(loaded.entries).not.toBe(stored.entries)
    expect(loaded.entries['0']).not.toBe(stored.entries['0'])
    expect(loaded.entries['0']?.notebooks[0]).not.toBe(stored.entries['0']?.notebooks[0])

    if (loaded.entries['0']?.notebooks[0] !== undefined) {
      loaded.entries['0'].notebooks[0].title = 'Mutated'
    }
    expect(stored.entries['0']?.notebooks[0]?.title).toBe('First notebook')
  })
})
