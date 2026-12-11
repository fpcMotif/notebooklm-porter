import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'
import { IpcError } from './fx/errors'
import {
  decodeExtractResponse,
  decodePorterMessage,
  hasMessageType,
  unwrapPorterReply,
  type PorterMessage,
  type PorterReply,
} from './messaging'

const binding = { authuser: 0, accountEmail: 'porter@example.com' }
const target = { ...binding, notebookId: 'notebook-1' }
const capture = {
  kind: 'web' as const,
  web: {
    id: 'page-1',
    url: 'https://example.com',
    title: 'Example',
    mode: 'page' as const,
    text: 'Captured text',
  },
}

const validMessagesByType: {
  [K in PorterMessage['type']]: Extract<PorterMessage, { type: K }>
} = {
  'porter/detect': { type: 'porter/detect', url: 'https://example.com' },
  'porter/capture-url': {
    type: 'porter/capture-url',
    url: 'https://example.com',
    tabId: 1,
    options: { enrichTranscripts: true },
  },
  'porter/capture-page': { type: 'porter/capture-page', tabId: 1 },
  'porter/capture-result': { type: 'porter/capture-result', capture },
  'porter/list-docs': { type: 'porter/list-docs' },
  'porter/delete-doc': { type: 'porter/delete-doc', docId: 'doc-1' },
  'porter/export': { type: 'porter/export', docIds: ['doc-1'], format: 'markdown' },
  'porter/export-vault': { type: 'porter/export-vault', docIds: ['doc-1'] },
  'porter/queue-enqueue': { type: 'porter/queue-enqueue', docIds: ['doc-1'], target },
  'porter/queue-status': { type: 'porter/queue-status' },
  'porter/queue-retry': { type: 'porter/queue-retry', jobIds: ['job-1'] },
  'porter/watch-create': { type: 'porter/watch-create', docId: 'doc-1', target },
  'porter/watch-list': { type: 'porter/watch-list' },
  'porter/watch-remove': { type: 'porter/watch-remove', watchId: 'watch-1' },
  'porter/list-notebooks': { type: 'porter/list-notebooks', account: binding, forceRefresh: true },
  'porter/create-notebook': {
    type: 'porter/create-notebook',
    account: binding,
    title: 'New notebook',
  },
  'porter/nblm-scan-console': { type: 'porter/nblm-scan-console', target },
  'porter/nblm-dedupe': { type: 'porter/nblm-dedupe', target },
  'porter/nblm-retry-source': { type: 'porter/nblm-retry-source', target, sourceId: 'source-1' },
  'porter/accounts-refresh': { type: 'porter/accounts-refresh' },
  'porter/get-settings': { type: 'porter/get-settings' },
  'porter/update-settings': { type: 'porter/update-settings', patch: { driveClientId: '' } },
  'porter/backup-drive': { type: 'porter/backup-drive', docIds: ['doc-1'] },
  'porter/debug-log': { type: 'porter/debug-log' },
  'porter/debug-clear': { type: 'porter/debug-clear' },
}

const validMessages: readonly PorterMessage[] = Object.values(validMessagesByType)

describe('decodePorterMessage', () => {
  it('decodes every known message tag and drops extra top-level fields', () => {
    for (const message of validMessages) {
      const wire = { ...message, ignoredByNewerVersion: true }
      const decoded = decodePorterMessage(wire)
      expect(decoded).toEqual(message)
      expect(decoded).not.toBe(wire)
    }
  })

  it('rebuilds nested mutable payloads', () => {
    const wire = {
      type: 'porter/capture-result',
      capture: { ...capture, web: { ...capture.web } },
    }

    const decoded = decodePorterMessage(wire)

    expect(decoded).toEqual(wire)
    if (decoded?.type !== 'porter/capture-result' || decoded.capture.kind !== 'web') {
      throw new Error('expected decoded web capture')
    }
    expect(decoded.capture).not.toBe(wire.capture)
    expect(decoded.capture.web).not.toBe(wire.capture.web)
  })

  it.each([
    ['non-object', 'porter/detect'],
    ['unknown tag', { type: 'porter/unknown' }],
    ['non-string tag', { type: 42 }],
    ['missing required field', { type: 'porter/detect' }],
    ['unsafe tab id', { type: 'porter/capture-page', tabId: 1.5 }],
    [
      'invalid capture option',
      { type: 'porter/capture-url', url: 'x', tabId: 1, options: { enrichTranscripts: false } },
    ],
    ['invalid capture', { type: 'porter/capture-result', capture: { kind: 'web', web: {} } }],
    ['invalid id list', { type: 'porter/export', docIds: [1], format: 'markdown' }],
    ['invalid format', { type: 'porter/export', docIds: [], format: 'text' }],
    [
      'invalid account binding',
      { type: 'porter/list-notebooks', account: { authuser: 0, accountEmail: ' ' } },
    ],
    [
      'invalid notebook target',
      { type: 'porter/watch-create', docId: 'doc', target: { ...binding, notebookId: '' } },
    ],
    [
      'invalid force refresh',
      { type: 'porter/list-notebooks', account: binding, forceRefresh: false },
    ],
    ['invalid settings patch', { type: 'porter/update-settings', patch: { unknown: true } }],
    ['explicit undefined', { type: 'porter/delete-doc', docId: undefined }],
  ])('rejects %s', (_reason, value) => {
    expect(decodePorterMessage(value)).toBeUndefined()
  })

  it('rejects inherited message and target fields', () => {
    expect(
      decodePorterMessage(Object.create({ type: 'porter/detect', url: 'https://example.com' })),
    ).toBeUndefined()
    expect(
      decodePorterMessage({
        type: 'porter/queue-enqueue',
        docIds: [],
        target: Object.create(target),
      }),
    ).toBeUndefined()
  })
})

describe('decodeExtractResponse', () => {
  it('decodes and rebuilds a successful capture response', () => {
    const wire = { ok: true, capture, ignored: true }
    expect(decodeExtractResponse(wire)).toEqual({ ok: true, capture })
    expect(decodeExtractResponse(wire)?.ok).toBe(true)
  })

  it('decodes a failed response', () => {
    expect(decodeExtractResponse({ ok: false, error: 'not implemented yet' })).toEqual({
      ok: false,
      error: 'not implemented yet',
    })
  })

  it.each([
    'garbage',
    null,
    { ok: 'true', capture },
    { ok: true, capture: { kind: 'thread', thread: {} } },
    { ok: false, error: 42 },
  ])('rejects malformed replies', (value) => {
    expect(decodeExtractResponse(value)).toBeUndefined()
  })
})

describe('hasMessageType', () => {
  it('matches when type equals the given literal', () => {
    expect(hasMessageType({ type: 'porter/extract-thread' }, 'porter/extract-thread')).toBe(true)
  })

  it('does not match a different type or non-object value', () => {
    expect(hasMessageType({ type: 'porter/dom-deliver' }, 'porter/extract-thread')).toBe(false)
    expect(hasMessageType('porter/extract-thread', 'porter/extract-thread')).toBe(false)
    expect(hasMessageType(null, 'porter/extract-thread')).toBe(false)
  })
})

describe('unwrapPorterReply', () => {
  it('extracts the payload from an ok:true reply', async () => {
    const reply: PorterReply<'porter/list-docs'> = { ok: true, docs: [] }
    const payload = await Effect.runPromise(unwrapPorterReply(reply))
    expect(payload).toEqual({ docs: [] })
  })

  it('extracts an empty payload from an ok:true reply with no fields', async () => {
    const reply: PorterReply<'porter/delete-doc'> = { ok: true }
    const payload = await Effect.runPromise(unwrapPorterReply(reply))
    expect(payload).toEqual({})
  })

  it('fails with IpcError carrying the reply error on ok:false', async () => {
    const reply: PorterReply<'porter/list-docs'> = { ok: false, error: 'boom' }
    const failure = await Effect.runPromise(Effect.flip(unwrapPorterReply(reply)))
    expect(failure).toBeInstanceOf(IpcError)
    expect(failure.reason).toBe('boom')
  })

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['primitive', 'oops'],
    ['array', []],
    ['missing ok', {}],
    ['non-boolean ok', { ok: 'true', docs: [] }],
    ['non-plain prototype', Object.create({ ok: true, docs: [] })],
    ['malformed error field', { ok: false, error: 42 }],
  ])('fails with IpcError instead of throwing on %s reply', async (_label, malformed) => {
    const failure = await Effect.runPromise(
      Effect.flip(unwrapPorterReply(malformed as unknown as PorterReply<'porter/list-docs'>)),
    )
    expect(failure).toBeInstanceOf(IpcError)
    expect(failure.reason.length).toBeGreaterThan(0)
  })
})
