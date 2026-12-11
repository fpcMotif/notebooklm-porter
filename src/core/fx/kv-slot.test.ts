import { assert, describe, it } from '@effect/vitest'
import { Effect } from 'effect'
import { kvSlot } from './kv-slot'
import { kvTest } from './testing'

interface Widget {
  n: number
}

function decodeWidget(stored: unknown): Widget | undefined {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return undefined
  if (!('n' in stored) || typeof stored.n !== 'number' || !Number.isFinite(stored.n)) {
    return undefined
  }
  return { n: stored.n }
}

describe('kvSlot', () => {
  it.effect('load returns the empty state when the key is missing', () =>
    Effect.gen(function* () {
      const slot = kvSlot<Widget>('widget', () => ({ n: 0 }), decodeWidget)
      const value = yield* slot.load()
      assert.deepStrictEqual(value, { n: 0 })
    }).pipe(Effect.provide(kvTest())),
  )

  it.effect('load decodes a valid stored value', () =>
    Effect.gen(function* () {
      const slot = kvSlot<Widget>('widget', () => ({ n: 0 }), decodeWidget)
      const value = yield* slot.load()
      assert.deepStrictEqual(value, { n: 5 })
    }).pipe(Effect.provide(kvTest({ widget: { n: 5 } }))),
  )

  it.effect('load applies the decode transform to the stored value', () =>
    Effect.gen(function* () {
      const slot = kvSlot<Widget>(
        'widget',
        () => ({ n: 0 }),
        (stored) => {
          const decoded = decodeWidget(stored)
          return decoded === undefined ? undefined : { n: decoded.n * 2 }
        },
      )
      const value = yield* slot.load()
      assert.deepStrictEqual(value, { n: 10 })
    }).pipe(Effect.provide(kvTest({ widget: { n: 5 } }))),
  )

  it.effect('load falls back to empty() when decode returns undefined', () =>
    Effect.gen(function* () {
      const slot = kvSlot<Widget>('widget', () => ({ n: -1 }), decodeWidget)
      const value = yield* slot.load()
      assert.deepStrictEqual(value, { n: -1 })
    }).pipe(Effect.provide(kvTest({ widget: { n: 'corrupt' } }))),
  )

  it.effect('save round-trips through a subsequent load', () =>
    Effect.gen(function* () {
      const slot = kvSlot<Widget>('widget', () => ({ n: 0 }), decodeWidget)
      yield* slot.save({ n: 42 })
      const value = yield* slot.load()
      assert.deepStrictEqual(value, { n: 42 })
    }).pipe(Effect.provide(kvTest())),
  )
})
