import { assert, describe, it } from '@effect/vitest'
import { Effect, Fiber, Result } from 'effect'
import { MAX_PAGE_TEXT_LENGTH } from '../context-menu/capture'
import { AlarmError, FetchError, HttpStatusError, IpcError } from './errors'
import {
  MAX_PAGE_SNAPSHOT_CHARS,
  extractPageSnapshot,
  makeAlarms,
  makeHttp,
  makeScripting,
  makeTabs,
} from './services'

function fakeFetch(impl: (url: string, init?: RequestInit) => Promise<Response>): typeof fetch {
  return impl as unknown as typeof fetch
}

describe('makeHttp', () => {
  it.effect('text() resolves on a 200 response', () =>
    Effect.gen(function* () {
      const http = makeHttp(fakeFetch(async () => new Response('hello', { status: 200 })))
      const body = yield* http.text('https://example.com')
      assert.strictEqual(body, 'hello')
    }),
  )

  it.effect('json() resolves parsed JSON on a 200 response', () =>
    Effect.gen(function* () {
      const http = makeHttp(
        fakeFetch(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })),
      )
      const body = yield* http.json('https://example.com')
      assert.deepStrictEqual(body, { ok: true })
    }),
  )

  it.effect('maps a rejected fetch to FetchError', () =>
    Effect.gen(function* () {
      const http = makeHttp(
        fakeFetch(async () => {
          throw new Error('network down')
        }),
      )
      const result = yield* Effect.result(http.text('https://example.com'))
      assert.isTrue(Result.isFailure(result))
      if (Result.isFailure(result)) {
        assert.instanceOf(result.failure, FetchError)
        assert.strictEqual(result.failure.url, 'https://example.com')
      }
    }),
  )

  it.effect('maps a non-ok response to HttpStatusError', () =>
    Effect.gen(function* () {
      const http = makeHttp(fakeFetch(async () => new Response('nope', { status: 500 })))
      const result = yield* Effect.result(http.text('https://example.com'))
      assert.isTrue(Result.isFailure(result))
      if (Result.isFailure(result)) {
        assert.instanceOf(result.failure, HttpStatusError)
        assert.strictEqual(result.failure.status, 500)
      }
    }),
  )

  it.effect('maps a rejected .json() body read to FetchError', () =>
    Effect.gen(function* () {
      const http = makeHttp(fakeFetch(async () => new Response('not json', { status: 200 })))
      const result = yield* Effect.result(http.json('https://example.com'))
      assert.isTrue(Result.isFailure(result))
      if (Result.isFailure(result)) {
        assert.instanceOf(result.failure, FetchError)
      }
    }),
  )

  it.effect('aborts the underlying fetch when the effect is interrupted', () =>
    Effect.gen(function* () {
      let signal: AbortSignal | undefined
      const http = makeHttp(
        fakeFetch(
          (_url, init) =>
            new Promise<Response>((_resolve, reject) => {
              signal = init?.signal ?? undefined
              signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
            }),
        ),
      )
      const fiber = yield* http.text('https://example.com').pipe(Effect.forkChild)
      yield* Effect.yieldNow

      yield* Fiber.interrupt(fiber)

      assert.isTrue(signal?.aborted)
    }),
  )
})

describe('makeAlarms', () => {
  it.effect('schedules and clears named alarms', () =>
    Effect.gen(function* () {
      const calls: unknown[][] = []
      const alarms = makeAlarms({
        create: async (name, info) => {
          calls.push(['create', name, info])
        },
        clear: async (name) => {
          calls.push(['clear', name])
          return true
        },
      })

      yield* alarms.schedule('porter/ingest-drain', 1234)
      const cleared = yield* alarms.clear('porter/ingest-drain')

      assert.isTrue(cleared)
      assert.deepStrictEqual(calls, [
        ['create', 'porter/ingest-drain', { when: 1234 }],
        ['clear', 'porter/ingest-drain'],
      ])
    }),
  )

  it.effect('maps alarm API failures to AlarmError with the operation', () =>
    Effect.gen(function* () {
      const alarms = makeAlarms({
        create: async () => {
          throw new Error('not allowed')
        },
        clear: async () => {
          throw new Error('not allowed')
        },
      })

      const scheduled = yield* Effect.result(alarms.schedule('porter/ingest-drain', 1234))
      const cleared = yield* Effect.result(alarms.clear('porter/ingest-drain'))

      assert.isTrue(Result.isFailure(scheduled))
      assert.isTrue(Result.isFailure(cleared))
      if (Result.isFailure(scheduled)) {
        assert.instanceOf(scheduled.failure, AlarmError)
        assert.strictEqual(scheduled.failure.operation, 'schedule')
      }
      if (Result.isFailure(cleared)) {
        assert.instanceOf(cleared.failure, AlarmError)
        assert.strictEqual(cleared.failure.operation, 'clear')
      }
    }),
  )
})

describe('makeScripting', () => {
  it.effect('returns the first injected page result', () =>
    Effect.gen(function* () {
      const calls: unknown[] = []
      const scripting = makeScripting({
        executeScript: async (details) => {
          calls.push(details)
          return [{ result: { title: 'Article', text: 'Readable text' } }]
        },
      })

      const page = yield* scripting.extractPageText(42)

      assert.deepStrictEqual(page, { title: 'Article', text: 'Readable text' })
      assert.strictEqual(calls.length, 1)
    }),
  )

  it.effect('maps a missing injected result to IpcError', () =>
    Effect.gen(function* () {
      const scripting = makeScripting({ executeScript: async () => [] })
      const result = yield* Effect.result(scripting.extractPageText(42))

      assert.isTrue(Result.isFailure(result))
      if (Result.isFailure(result)) assert.instanceOf(result.failure, IpcError)
    }),
  )
})

function withDocument(title: string, html: string, run: () => void): void {
  const prevTitle = document.title
  const prevHtml = document.body.innerHTML
  try {
    document.title = title
    document.body.innerHTML = html
    run()
  } finally {
    document.title = prevTitle
    document.body.innerHTML = prevHtml
  }
}

describe('extractPageSnapshot', () => {
  it('stays aligned with context-menu MAX_PAGE_TEXT_LENGTH', () => {
    assert.strictEqual(MAX_PAGE_SNAPSHOT_CHARS, MAX_PAGE_TEXT_LENGTH)
  })

  it('prefers article over main and body, and trims document.title', () => {
    withDocument(
      '  Article Title  ',
      '<div>Body text</div><main>Main text</main><article>Article text</article>',
      () => {
        assert.deepStrictEqual(extractPageSnapshot(), {
          title: 'Article Title',
          text: 'Article text',
        })
      },
    )
  })

  it('falls back to main when article is absent', () => {
    withDocument('Main Page', '<div>Body text</div><main>Main text</main>', () => {
      assert.deepStrictEqual(extractPageSnapshot(), {
        title: 'Main Page',
        text: 'Main text',
      })
    })
  })

  it('falls back to body when both article and main are absent', () => {
    withDocument('Body Page', '<section>Body fallback</section>', () => {
      assert.deepStrictEqual(extractPageSnapshot(), {
        title: 'Body Page',
        text: 'Body fallback',
      })
    })
  })

  it('caps extracted text at MAX_PAGE_SNAPSHOT_CHARS', () => {
    const oversized = 'x'.repeat(MAX_PAGE_SNAPSHOT_CHARS + 50)
    withDocument('Long Page', `<article>${oversized}</article>`, () => {
      const snapshot = extractPageSnapshot()
      assert.strictEqual(snapshot.text.length, MAX_PAGE_SNAPSHOT_CHARS)
      assert.strictEqual(snapshot.text, 'x'.repeat(MAX_PAGE_SNAPSHOT_CHARS))
    })
  })
})

describe('makeTabs', () => {
  it.effect('reports the active tab id and url when both are present', () =>
    Effect.gen(function* () {
      const tabs = makeTabs({
        query: async () => [{ id: 7, url: 'https://example.com' }],
        sendMessage: async () => 'unused',
      })

      const tab = yield* tabs.activeTab()

      assert.deepStrictEqual(tab, { id: 7, url: 'https://example.com' })
    }),
  )

  it.effect('omits id and url fields entirely when the active tab reports neither', () =>
    Effect.gen(function* () {
      const tabs = makeTabs({
        query: async () => [{}],
        sendMessage: async () => 'unused',
      })

      const tab = yield* tabs.activeTab()

      assert.deepStrictEqual(tab, {})
      assert.isFalse('id' in tab)
      assert.isFalse('url' in tab)
    }),
  )

  it.effect('maps a rejected tabs.query to IpcError', () =>
    Effect.gen(function* () {
      const tabs = makeTabs({
        query: async () => {
          throw new Error('no active tab')
        },
        sendMessage: async () => 'unused',
      })

      const result = yield* Effect.result(tabs.activeTab())

      assert.isTrue(Result.isFailure(result))
      if (Result.isFailure(result)) assert.instanceOf(result.failure, IpcError)
    }),
  )

  it.effect('maps a rejected tabs.sendMessage to IpcError', () =>
    Effect.gen(function* () {
      const tabs = makeTabs({
        query: async () => [],
        sendMessage: async () => {
          throw new Error('receiving end does not exist')
        },
      })

      const result = yield* Effect.result(tabs.sendMessage(42, { type: 'ping' }))

      assert.isTrue(Result.isFailure(result))
      if (Result.isFailure(result)) assert.instanceOf(result.failure, IpcError)
    }),
  )

  it.effect('relays a successful tabs.sendMessage response', () =>
    Effect.gen(function* () {
      const calls: unknown[] = []
      const tabs = makeTabs({
        query: async () => [],
        sendMessage: async (tabId, message) => {
          calls.push([tabId, message])
          return { ok: true }
        },
      })

      const response = yield* tabs.sendMessage(42, { type: 'ping' })

      assert.deepStrictEqual(response, { ok: true })
      assert.deepStrictEqual(calls, [[42, { type: 'ping' }]])
    }),
  )
})
