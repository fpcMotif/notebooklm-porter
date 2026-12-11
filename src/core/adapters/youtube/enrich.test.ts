import { assert, it as effectIt } from '@effect/vitest'
import { Deferred, Effect, Fiber, Layer } from 'effect'
import { TestClock } from 'effect/testing'
import { describe, expect, it } from 'vitest'
import type { DebugEntry } from '../../debug'
import { FetchError, HttpStatusError } from '../../fx/errors'
import type { VideoEntry } from '../../model/types'
import { Http, type HttpInit } from '../../fx/services'
import { debugLogTest } from '../../fx/testing'
import { enrichPlaylistTranscripts, MAX_TRANSCRIPT_VIDEOS } from './enrich'

function video(videoId: string, index: number): VideoEntry {
  return {
    videoId,
    url: `https://www.youtube.com/watch?v=${videoId}`,
    title: `Video ${index}`,
    index,
  }
}

function watchHtml(captionUrl?: string): string {
  const playerResponse =
    captionUrl === undefined
      ? {}
      : {
          captions: {
            playerCaptionsTracklistRenderer: {
              captionTracks: [{ baseUrl: captionUrl, languageCode: 'en' }],
            },
          },
        }
  return `<script>ytInitialPlayerResponse = ${JSON.stringify(playerResponse)};</script><script>var ytInitialData = {};</script>`
}

describe('enrichPlaylistTranscripts', () => {
  it('stores a successful transcript snapshot without exposing its caption URL', async () => {
    const source = video('aaaaaaaaaaa', 1)
    const calls: string[] = []
    const layer = Layer.succeed(
      Http,
      Http.of({
        text: (url: string) => {
          calls.push(url)
          if (url === source.url) {
            return Effect.succeed(watchHtml('https://captions.example.test/get?lang=en'))
          }
          return Effect.succeed('{"events":[{"tStartMs":0,"segs":[{"utf8":"Hello"}]}]}')
        },
        json: () => Effect.die('unused in transcript enrichment'),
      }),
    )

    const docs = await Effect.runPromise(
      enrichPlaylistTranscripts([source]).pipe(Effect.provide(Layer.merge(layer, debugLogTest()))),
    )

    expect(docs).toMatchObject([
      {
        videoId: source.videoId,
        url: source.url,
        title: source.title,
        markdown: expect.stringContaining('## Transcript'),
      },
    ])
    expect(calls).toEqual([source.url, 'https://captions.example.test/get?lang=en&fmt=json3'])
  })

  it('degrades failed and empty transcript fetches to no snapshot', async () => {
    const failed = video('bbbbbbbbbbb', 1)
    const empty = video('ccccccccccc', 2)
    const layer = Layer.succeed(
      Http,
      Http.of({
        text: (url: string) => {
          if (url === failed.url) return Effect.fail(new HttpStatusError({ url, status: 503 }))
          if (url === empty.url) {
            return Effect.succeed(watchHtml('https://captions.example.test/empty'))
          }
          return Effect.succeed('')
        },
        json: () => Effect.die('unused in transcript enrichment'),
      }),
    )

    await expect(
      Effect.runPromise(
        enrichPlaylistTranscripts([failed, empty]).pipe(
          Effect.provide(Layer.merge(layer, debugLogTest())),
        ),
      ),
    ).resolves.toEqual([])
  })

  effectIt.effect('degrades a stalled video fetch instead of blocking playlist capture', () =>
    Effect.gen(function* () {
      const source = video('jjjjjjjjjjj', 1)
      const layer = Layer.succeed(
        Http,
        Http.of({
          text: () => Effect.never,
          json: () => Effect.die('unused in transcript enrichment'),
        }),
      )
      const fiber = yield* Effect.race(
        enrichPlaylistTranscripts([source]).pipe(
          Effect.provide(Layer.merge(layer, debugLogTest())),
          Effect.map((docs) => ({ kind: 'result' as const, docs })),
        ),
        Effect.sleep('21 seconds').pipe(Effect.as({ kind: 'deadline' as const })),
      ).pipe(Effect.forkChild)

      yield* TestClock.adjust('21 seconds')
      const outcome = yield* Fiber.join(fiber)

      assert.strictEqual(outcome.kind, 'result')
      if (outcome.kind === 'result') assert.deepStrictEqual(outcome.docs, [])
    }),
  )

  it('bounds enrichment to the first 200 playlist videos', async () => {
    const videos = Array.from({ length: MAX_TRANSCRIPT_VIDEOS + 1 }, (_, index) =>
      video(`id${String(index).padStart(9, '0')}`, index + 1),
    )
    const calls: string[] = []
    const layer = Layer.succeed(
      Http,
      Http.of({
        text: (url: string) => {
          calls.push(url)
          return Effect.succeed(watchHtml())
        },
        json: () => Effect.die('unused in transcript enrichment'),
      }),
    )

    await Effect.runPromise(
      enrichPlaylistTranscripts(videos).pipe(Effect.provide(Layer.merge(layer, debugLogTest()))),
    )

    expect(calls).toHaveLength(MAX_TRANSCRIPT_VIDEOS)
    expect(calls).not.toContain(videos[MAX_TRANSCRIPT_VIDEOS]?.url)
  })

  effectIt.effect('bounds concurrent video fetches to at most 4 in flight across >=8 videos', () =>
    Effect.gen(function* () {
      const videos = Array.from({ length: 10 }, (_, index) =>
        video(`cc${String(index).padStart(9, '0')}`, index + 1),
      )
      const startedFlags = yield* Effect.forEach(videos, () => Deferred.make<void>())
      const gates = yield* Effect.forEach(videos, () => Deferred.make<void>())
      let started = 0
      let inFlight = 0
      let maxInFlight = 0

      const layer = Layer.succeed(
        Http,
        Http.of({
          text: () =>
            Effect.gen(function* () {
              const order = started
              started += 1
              inFlight += 1
              maxInFlight = Math.max(maxInFlight, inFlight)
              const flag = startedFlags[order]
              const gate = gates[order]
              if (flag === undefined || gate === undefined) {
                return yield* Effect.die(`Unexpected call order: ${order}`)
              }
              yield* Deferred.succeed(flag, undefined)
              yield* Deferred.await(gate)
              inFlight -= 1
              return watchHtml()
            }),
          json: () => Effect.die('unused in concurrency test'),
        }),
      )

      const fiber = yield* enrichPlaylistTranscripts(videos).pipe(
        Effect.provide(Layer.merge(layer, debugLogTest())),
        Effect.forkChild,
      )

      for (let i = 0; i < 4; i++) {
        const flag = startedFlags[i]
        if (flag !== undefined) yield* Deferred.await(flag)
      }
      yield* Effect.yieldNow
      yield* Effect.yieldNow
      assert.strictEqual(started, 4)
      assert.strictEqual(inFlight, 4)
      assert.strictEqual(maxInFlight, 4)

      for (let i = 0; i < videos.length; i++) {
        const gate = gates[i]
        if (gate !== undefined) yield* Deferred.succeed(gate, undefined)
        const nextFlag = startedFlags[i + 4]
        if (nextFlag !== undefined) {
          yield* Deferred.await(nextFlag)
          assert.isAtMost(inFlight, 4)
        }
      }

      const docs = yield* Fiber.join(fiber)
      assert.deepStrictEqual(docs, [])
      assert.strictEqual(started, 10)
      assert.strictEqual(inFlight, 0)
      assert.isAtMost(maxInFlight, 4)
      assert.strictEqual(maxInFlight, 4)
    }),
  )

  it('never leaks signed caption URLs or query tokens into debug logs on success or failure', async () => {
    const okVideo = video('ddddddddddd', 1)
    const statusFailVideo = video('eeeeeeeeeee', 2)
    const fetchFailVideo = video('fffffffffff', 3)
    const okCaptionUrl =
      'https://www.youtube.com/api/timedtext?v=ddddddddddd&signature=SECRET_SIG_OK&expire=9999999999&key=yt8'
    const statusFailCaptionUrl =
      'https://www.youtube.com/api/timedtext?v=eeeeeeeeeee&signature=SECRET_SIG_403&expire=8888888888&key=yt8'
    const fetchFailCaptionUrl =
      'https://www.youtube.com/api/timedtext?v=fffffffffff&signature=SECRET_SIG_NET&expire=7777777777&key=yt8'
    const logs: DebugEntry[] = []

    const layer = Layer.succeed(
      Http,
      Http.of({
        text: (url: string) => {
          if (url === okVideo.url) return Effect.succeed(watchHtml(okCaptionUrl))
          if (url === statusFailVideo.url) return Effect.succeed(watchHtml(statusFailCaptionUrl))
          if (url === fetchFailVideo.url) return Effect.succeed(watchHtml(fetchFailCaptionUrl))
          if (url === `${okCaptionUrl}&fmt=json3`) {
            return Effect.succeed('{"events":[{"tStartMs":0,"segs":[{"utf8":"Redacted test"}]}]}')
          }
          if (url === `${statusFailCaptionUrl}&fmt=json3`) {
            return Effect.fail(new HttpStatusError({ url, status: 403 }))
          }
          if (url === `${fetchFailCaptionUrl}&fmt=json3`) {
            return Effect.fail(new FetchError({ url, cause: `network failure for ${url}` }))
          }
          return Effect.die(`Unexpected URL: ${url}`)
        },
        json: () => Effect.die('unused in log redaction test'),
      }),
    )

    const docs = await Effect.runPromise(
      enrichPlaylistTranscripts([okVideo, statusFailVideo, fetchFailVideo]).pipe(
        Effect.provide(Layer.merge(layer, debugLogTest(logs))),
      ),
    )

    expect(docs).toHaveLength(1)
    expect(logs.length).toBeGreaterThan(0)
    const serialized = JSON.stringify(logs)
    for (const secret of [
      'timedtext',
      'signature=',
      'SECRET_SIG_OK',
      'SECRET_SIG_403',
      'SECRET_SIG_NET',
      'expire=',
      '9999999999',
      '8888888888',
      '7777777777',
    ]) {
      expect(serialized).not.toContain(secret)
    }
  })

  it('falls back to the InnerTube /youtubei/v1/player API when watch HTML omits inline captionTracks', async () => {
    const source = video('ggggggggggg', 1)
    const context = { client: { clientName: 'WEB', clientVersion: '2.20260706' } }
    const htmlWithInnertube = `<script>ytInitialPlayerResponse = {};</script><script>ytcfg.set({"INNERTUBE_API_KEY":"AIzaTestKey","INNERTUBE_CONTEXT":${JSON.stringify(context)},"INNERTUBE_CONTEXT_CLIENT_NAME":1});</script><script>var ytInitialData = {};</script>`
    const jsonCalls: Array<{ url: string; init?: HttpInit }> = []

    const layer = Layer.succeed(
      Http,
      Http.of({
        text: (url: string) => {
          if (url === source.url) return Effect.succeed(htmlWithInnertube)
          if (url === 'https://captions.example.test/from-player?lang=en&fmt=json3') {
            return Effect.succeed('{"events":[{"tStartMs":0,"segs":[{"utf8":"From player API"}]}]}')
          }
          return Effect.die(`Unexpected text URL: ${url}`)
        },
        json: (url: string, init?: HttpInit) => {
          jsonCalls.push({ url, ...(init !== undefined ? { init } : {}) })
          return Effect.succeed({
            captions: {
              playerCaptionsTracklistRenderer: {
                captionTracks: [
                  {
                    baseUrl: 'https://captions.example.test/from-player?lang=en',
                    languageCode: 'en',
                  },
                ],
              },
            },
          })
        },
      }),
    )

    const docs = await Effect.runPromise(
      enrichPlaylistTranscripts([source]).pipe(Effect.provide(Layer.merge(layer, debugLogTest()))),
    )

    expect(jsonCalls).toHaveLength(1)
    expect(jsonCalls[0]?.url).toBe('https://www.youtube.com/youtubei/v1/player?key=AIzaTestKey')
    expect(jsonCalls[0]?.init?.method).toBe('POST')
    expect(JSON.parse(jsonCalls[0]?.init?.body ?? '{}')).toEqual({
      context,
      videoId: source.videoId,
    })
    expect(docs).toMatchObject([
      {
        videoId: source.videoId,
        markdown: expect.stringContaining('From player API'),
      },
    ])
  })

  it('gracefully falls back to no snapshot when both inline tracks are absent and the player API fails', async () => {
    const source = video('hhhhhhhhhhh', 1)
    const context = { client: { clientName: 'WEB', clientVersion: '2.20260706' } }
    const htmlWithInnertube = `<script>ytInitialPlayerResponse = {};</script><script>ytcfg.set({"INNERTUBE_API_KEY":"AIzaTestKey","INNERTUBE_CONTEXT":${JSON.stringify(context)},"INNERTUBE_CONTEXT_CLIENT_NAME":1});</script><script>var ytInitialData = {};</script>`
    const logs: DebugEntry[] = []

    const layer = Layer.succeed(
      Http,
      Http.of({
        text: (url: string) => {
          if (url === source.url) return Effect.succeed(htmlWithInnertube)
          return Effect.die(`Unexpected text URL: ${url}`)
        },
        json: (url: string) => Effect.fail(new HttpStatusError({ url, status: 503 })),
      }),
    )

    const docs = await Effect.runPromise(
      enrichPlaylistTranscripts([source]).pipe(
        Effect.provide(Layer.merge(layer, debugLogTest(logs))),
      ),
    )

    expect(docs).toEqual([])
    expect(logs[0]?.data).toMatchObject({
      consideredCount: 1,
      enrichedCount: 0,
      fallbackCount: 1,
      skips: { 'fetch-failed': 1 },
    })
  })
})
