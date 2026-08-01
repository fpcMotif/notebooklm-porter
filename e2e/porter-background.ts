const PORTER_MANIFEST_NAME = 'NotebookLM Porter'
const DOCS_STORAGE_KEY = 'porter/docs'
const QUEUE_STORAGE_KEY = 'porter/ingest-queue/v1'
const CDP_TIMEOUT_MS = 10000
const SOURCE_WAIT_MS = 15000
const SOURCE_POLL_MS = 500

type CdpTargetInfo = {
  id?: string
  type: string
  title?: string
  url: string
  webSocketDebuggerUrl?: string
}

type WorkerDiscoveryDiagnostic = {
  id?: string
  type?: string
  title?: string
  url?: string
  webSocketDebuggerUrl: boolean
  manifestName?: string
  error?: string
}

type SourceDocsReadDiagnostic = {
  key: typeof DOCS_STORAGE_KEY
  ok: boolean
  rawCount?: number
  docCount?: number
  detail?: string
}

type QueueReadDiagnostic = {
  key: typeof QUEUE_STORAGE_KEY
  ok: boolean
  jobCount?: number
  detail?: string
}

export type PorterBackgroundDiagnostics = {
  cdpTarget: string
  listEndpoint: string
  jsonListTargetCount: number
  serviceWorkers: readonly WorkerDiscoveryDiagnostic[]
  selectedWorker?: {
    id?: string
    url: string
    manifestName: typeof PORTER_MANIFEST_NAME
  }
  sourceDocReads: readonly SourceDocsReadDiagnostic[]
  queueReads: readonly QueueReadDiagnostic[]
}

export type CapturedSourceKind = 'thread' | 'playlist' | 'video' | 'web'

export type CapturedSourceSummary = {
  id: string
  kind: CapturedSourceKind
  title: string
  canonicalUrl: string
  capturedAt: string
  playlistVideoIds?: readonly string[]
  videoDocIds?: readonly string[]
}

export type CapturedSourceEvidence = CapturedSourceSummary & {
  previousCapturedAt?: string
  videoCount?: number
  videoIds?: readonly string[]
}

export type CapturedDocsSnapshot = {
  readAt: string
  docs: readonly CapturedSourceSummary[]
}

export type QueueJobEvidence = {
  id: string
  docIds: readonly string[]
  status: string
  target: {
    notebookId: string
    authuser: number
    accountEmail: string
  }
  unit: {
    kind: string
    id: string
    docId: string
    contentHash: string
  }
  enqueuedAt?: string
  updatedAt?: string
}

export type QueueJobsSnapshot = {
  readAt: string
  jobs: readonly QueueJobEvidence[]
}

export type QueueJobCurrentRunEvidence = {
  job: QueueJobEvidence
  freshness: 'created' | 'updated' | 'changed'
  changedFields: readonly string[]
  previous?: QueueJobEvidence
}

export type QueueJobFreshnessEvidence = {
  beforeReadAt: string
  afterReadAt: string
  currentRunJobs: readonly QueueJobCurrentRunEvidence[]
  preExistingMatchingJobs: readonly QueueJobEvidence[]
  afterMatchingJobs: readonly QueueJobEvidence[]
}

export type PorterBackgroundConnection = {
  diagnostics: () => PorterBackgroundDiagnostics
  snapshotSourceDocs: () => Promise<CapturedDocsSnapshot>
  snapshotQueueJobs: () => Promise<QueueJobsSnapshot>
  waitForCapturedSourceAfter: (
    before: CapturedDocsSnapshot,
    query: { canonicalUrl: string; kind: CapturedSourceKind },
    options?: { timeoutMs?: number },
  ) => Promise<CapturedSourceEvidence>
  requirePlaylistEntries: (
    source: CapturedSourceEvidence,
    expectedVideoIds: readonly string[],
  ) => CapturedSourceEvidence & { videoCount: number; videoIds: readonly string[] }
  requireFreshQueueJobsForSourceTarget: (
    docId: string,
    notebookId: string,
    expectedUnitIds: readonly string[],
    before: QueueJobsSnapshot,
  ) => Promise<QueueJobFreshnessEvidence>
  reloadExtension: () => Promise<void>
  close: () => void
}

type CdpPending = {
  method: string
  resolve: (value: unknown) => void
  reject: (reason: unknown) => void
}

type ParsedSourceDoc = CapturedSourceSummary & {
  markdown: string
}

function resolveCdpListEndpoint(cdpTarget: string | number): URL {
  if (typeof cdpTarget === 'number') {
    if (!Number.isSafeInteger(cdpTarget) || cdpTarget <= 0 || cdpTarget > 65535) {
      throw new Error(`Unsupported CDP port ${String(cdpTarget)}; expected a TCP port.`)
    }
    return new URL(`http://127.0.0.1:${cdpTarget}/json/list`)
  }

  const trimmed = cdpTarget.trim()
  if (/^\d+$/.test(trimmed)) {
    const port = Number(trimmed)
    if (!Number.isSafeInteger(port) || port <= 0 || port > 65535) {
      throw new Error(`Unsupported CDP port ${JSON.stringify(trimmed)}; expected a TCP port.`)
    }
    return new URL(`http://127.0.0.1:${port}/json/list`)
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error(
      `Unsupported CDP target ${JSON.stringify(trimmed)}; expected a numeric port or an http(s) endpoint.`,
    )
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(
      `Unsupported CDP target ${JSON.stringify(trimmed)}; expected a numeric port or an http(s) endpoint, not ${parsed.protocol}.`,
    )
  }
  parsed.pathname = '/json/list'
  parsed.search = ''
  parsed.hash = ''
  return parsed
}

function timeout<T>(promise: Promise<T>, ms: number, message: () => string): Promise<T> {
  const done = Promise.withResolvers<T>()
  const timer = setTimeout(() => done.reject(new Error(message())), ms)
  promise.then(
    (value) => {
      clearTimeout(timer)
      done.resolve(value)
    },
    (error: unknown) => {
      clearTimeout(timer)
      done.reject(error)
    },
  )
  return done.promise
}

function sleep(ms: number): Promise<void> {
  const done = Promise.withResolvers<void>()
  setTimeout(() => done.resolve(), ms)
  return done.promise
}

function parseCdpTargets(value: unknown): CdpTargetInfo[] {
  if (!Array.isArray(value)) throw new Error('/json/list did not return an array of CDP targets.')
  const targets: CdpTargetInfo[] = []
  for (const item of value) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) continue
    const candidate = item as {
      id?: unknown
      type?: unknown
      title?: unknown
      url?: unknown
      webSocketDebuggerUrl?: unknown
    }
    if (typeof candidate.type !== 'string' || typeof candidate.url !== 'string') continue
    targets.push({
      ...(typeof candidate.id === 'string' ? { id: candidate.id } : {}),
      type: candidate.type,
      ...(typeof candidate.title === 'string' ? { title: candidate.title } : {}),
      url: candidate.url,
      ...(typeof candidate.webSocketDebuggerUrl === 'string'
        ? { webSocketDebuggerUrl: candidate.webSocketDebuggerUrl }
        : {}),
    })
  }
  return targets
}

function parseProtocolMessage(data: string): unknown {
  try {
    return JSON.parse(data) as unknown
  } catch (error) {
    throw new Error(`Malformed CDP JSON frame: ${String(error)}`)
  }
}

function cdpErrorMessage(value: unknown): string {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return JSON.stringify(value)
  const error = value as { message?: unknown; code?: unknown; data?: unknown }
  const message = typeof error.message === 'string' ? error.message : JSON.stringify(value)
  const code = typeof error.code === 'number' ? ` (${error.code})` : ''
  const data = typeof error.data === 'string' ? `: ${error.data}` : ''
  return `${message}${code}${data}`
}

function exceptionDetails(value: unknown): string {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return JSON.stringify(value)
  const details = value as { text?: unknown; exception?: unknown }
  if (
    typeof details.exception === 'object' &&
    details.exception !== null &&
    !Array.isArray(details.exception)
  ) {
    const exception = details.exception as { description?: unknown; value?: unknown }
    if (typeof exception.description === 'string') return exception.description
    if (typeof exception.value === 'string') return exception.value
  }
  return typeof details.text === 'string' ? details.text : JSON.stringify(value)
}

class CdpClient {
  private nextId = 1
  private readonly pending = new Map<number, CdpPending>()

  constructor(private readonly ws: WebSocket) {
    this.ws.addEventListener('message', (event: MessageEvent) => {
      if (typeof event.data !== 'string') return
      let message: unknown
      try {
        message = parseProtocolMessage(event.data)
      } catch (error) {
        for (const pending of this.pending.values()) pending.reject(error)
        this.pending.clear()
        return
      }
      this.receive(message)
    })
    this.ws.addEventListener('close', () => {
      for (const pending of this.pending.values()) {
        pending.reject(new Error(`CDP websocket closed while waiting for ${pending.method}.`))
      }
      this.pending.clear()
    })
  }

  static async connect(webSocketDebuggerUrl: string): Promise<CdpClient> {
    const ws = new WebSocket(webSocketDebuggerUrl)
    const opened = Promise.withResolvers<void>()
    let settled = false
    ws.addEventListener('open', () => {
      settled = true
      opened.resolve()
    })
    ws.addEventListener('error', () => {
      if (!settled)
        opened.reject(new Error(`Could not open CDP websocket ${webSocketDebuggerUrl}.`))
    })
    ws.addEventListener('close', () => {
      if (!settled)
        opened.reject(new Error(`CDP websocket ${webSocketDebuggerUrl} closed before opening.`))
    })
    await timeout(
      opened.promise,
      CDP_TIMEOUT_MS,
      () => `Timed out opening CDP websocket ${webSocketDebuggerUrl}.`,
    )
    return new CdpClient(ws)
  }

  close(): void {
    this.ws.close()
  }

  request(method: string, params?: Record<string, unknown>): Promise<unknown> {
    const id = this.nextId
    this.nextId += 1
    const pending = Promise.withResolvers<unknown>()
    this.pending.set(id, { method, resolve: pending.resolve, reject: pending.reject })
    this.ws.send(JSON.stringify({ id, method, ...(params === undefined ? {} : { params }) }))
    return timeout(pending.promise, CDP_TIMEOUT_MS, () => `Timed out waiting for CDP ${method}.`)
  }

  async evaluate(expression: string): Promise<unknown> {
    const result = await this.request('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    if (typeof result !== 'object' || result === null || Array.isArray(result)) {
      throw new Error(`Malformed Runtime.evaluate response: ${JSON.stringify(result)}`)
    }
    const evaluation = result as { result?: unknown; exceptionDetails?: unknown }
    if (evaluation.exceptionDetails !== undefined) {
      throw new Error(`Runtime.evaluate threw: ${exceptionDetails(evaluation.exceptionDetails)}`)
    }
    if (
      typeof evaluation.result !== 'object' ||
      evaluation.result === null ||
      Array.isArray(evaluation.result)
    ) {
      throw new Error(`Malformed Runtime.evaluate remote object: ${JSON.stringify(result)}`)
    }
    const remote = evaluation.result as { type?: unknown; value?: unknown }
    if (remote.type === 'undefined') return undefined
    if (!Object.hasOwn(remote, 'value')) {
      throw new Error(
        `Runtime.evaluate did not return a by-value result: ${JSON.stringify(result)}`,
      )
    }
    return remote.value
  }

  private receive(message: unknown): void {
    if (typeof message !== 'object' || message === null || Array.isArray(message)) return
    const frame = message as { id?: unknown; result?: unknown; error?: unknown }
    if (typeof frame.id !== 'number') return
    const pending = this.pending.get(frame.id)
    if (pending === undefined) return
    this.pending.delete(frame.id)
    if (frame.error !== undefined) {
      pending.reject(new Error(`CDP ${pending.method} failed: ${cdpErrorMessage(frame.error)}`))
      return
    }
    pending.resolve(frame.result)
  }
}

class PorterBackgroundEvidence implements PorterBackgroundConnection {
  private readonly sourceDocReads: SourceDocsReadDiagnostic[] = []
  private readonly queueReads: QueueReadDiagnostic[] = []

  constructor(
    private readonly cdpTarget: string,
    private readonly listEndpoint: string,
    private readonly jsonListTargetCount: number,
    private readonly serviceWorkers: WorkerDiscoveryDiagnostic[],
    private readonly selectedWorker: {
      id?: string
      url: string
      manifestName: typeof PORTER_MANIFEST_NAME
    },
    private readonly client: CdpClient,
  ) {}

  diagnostics(): PorterBackgroundDiagnostics {
    return {
      cdpTarget: this.cdpTarget,
      listEndpoint: this.listEndpoint,
      jsonListTargetCount: this.jsonListTargetCount,
      serviceWorkers: this.serviceWorkers.map((worker) => ({ ...worker })),
      selectedWorker: { ...this.selectedWorker },
      sourceDocReads: this.sourceDocReads.map((read) => ({ ...read })),
      queueReads: this.queueReads.map((read) => ({ ...read })),
    }
  }

  async snapshotSourceDocs(): Promise<CapturedDocsSnapshot> {
    const docs = await this.listDocs()
    return {
      readAt: new Date().toISOString(),
      docs: docs.map(({ markdown: _markdown, ...doc }) => doc),
    }
  }

  async snapshotQueueJobs(): Promise<QueueJobsSnapshot> {
    return {
      readAt: new Date().toISOString(),
      jobs: await this.readQueueJobs(),
    }
  }

  async waitForCapturedSourceAfter(
    before: CapturedDocsSnapshot,
    query: { canonicalUrl: string; kind: CapturedSourceKind },
    options: { timeoutMs?: number } = {},
  ): Promise<CapturedSourceEvidence> {
    const timeoutMs = options.timeoutMs ?? SOURCE_WAIT_MS
    const deadline = Date.now() + timeoutMs
    let lastDetail = 'source was not checked yet'
    for (;;) {
      const docs = await this.listDocs()
      const located = this.locateCapturedSource(docs, before, query)
      if (located.ok) return located.source
      lastDetail = located.detail
      if (Date.now() >= deadline) {
        this.fail(
          `Missing new ${query.kind} SourceDoc evidence for ${query.canonicalUrl} after ${timeoutMs}ms: ${lastDetail}.`,
        )
      }
      await sleep(SOURCE_POLL_MS)
    }
  }

  requirePlaylistEntries(
    source: CapturedSourceEvidence,
    expectedVideoIds: readonly string[],
  ): CapturedSourceEvidence & { videoCount: number; videoIds: readonly string[] } {
    if (source.kind !== 'playlist')
      this.fail(`SourceDoc ${source.id} is ${source.kind}, expected playlist.`)
    if (source.videoCount === undefined) {
      this.fail(`Playlist SourceDoc ${source.id} did not expose video_count frontmatter.`)
    }
    if (source.videoIds === undefined) {
      this.fail(`Playlist SourceDoc ${source.id} did not expose stored playlistVideos inventory.`)
    }
    const actualVideoIds = source.videoIds
    if (
      source.videoCount !== expectedVideoIds.length ||
      actualVideoIds.length !== expectedVideoIds.length ||
      actualVideoIds.some((id, index) => id !== expectedVideoIds[index])
    ) {
      this.fail(
        `Playlist SourceDoc ${source.id} entries do not match the configured complete playlist: ${JSON.stringify(
          {
            videoCount: source.videoCount,
            actualVideoIds,
            expectedVideoIds,
          },
        )}`,
      )
    }
    if (source.videoDocIds !== undefined) {
      let previousPosition = -1
      for (const videoDocId of source.videoDocIds) {
        const position = actualVideoIds.indexOf(videoDocId)
        if (position < 0 || position <= previousPosition) {
          this.fail(
            `Playlist SourceDoc ${source.id} videoDocs do not match playlistVideos inventory: ${JSON.stringify(
              {
                videoDocIds: source.videoDocIds,
                playlistVideoIds: actualVideoIds,
              },
            )}`,
          )
        }
        previousPosition = position
      }
    }
    return { ...source, videoCount: source.videoCount, videoIds: actualVideoIds }
  }

  async requireFreshQueueJobsForSourceTarget(
    docId: string,
    notebookId: string,
    expectedUnitIds: readonly string[],
    before: QueueJobsSnapshot,
  ): Promise<QueueJobFreshnessEvidence> {
    const after = await this.snapshotQueueJobs()
    const afterMatchingJobs = this.matchQueueJobs(after.jobs, docId, notebookId)
    const preExistingMatchingJobs = this.matchQueueJobs(before.jobs, docId, notebookId)

    if (afterMatchingJobs.length === 0) {
      this.fail(
        `No durable queue job matched captured doc ${docId} and DOM-selected notebook ${notebookId} after Choose click: ${JSON.stringify(
          {
            beforeReadAt: before.readAt,
            afterReadAt: after.readAt,
            preExistingMatchingJobs,
            beforeDocCandidates: this.queueJobCandidatesForDoc(before.jobs, docId),
            afterDocCandidates: this.queueJobCandidatesForDoc(after.jobs, docId),
          },
        )}`,
      )
    }

    const beforeById = new Map(before.jobs.map((job) => [job.id, job]))
    const currentRunJobs: QueueJobCurrentRunEvidence[] = []
    for (const job of afterMatchingJobs) {
      const previous = beforeById.get(job.id)
      if (previous === undefined) {
        currentRunJobs.push({
          job,
          freshness: 'created',
          changedFields: ['id'],
        })
        continue
      }

      const changedFields = this.changedQueueJobFields(previous, job)
      const deliveryChanged = changedFields.some((field) => field !== 'status')
      if (!deliveryChanged) continue
      currentRunJobs.push({
        job,
        freshness: changedFields.includes('updatedAt') ? 'updated' : 'changed',
        changedFields,
        previous,
      })
    }

    if (currentRunJobs.length === 0) {
      this.fail(
        `Queue jobs matching captured doc ${docId} and DOM-selected notebook ${notebookId} were not created or delivery-updated by the Choose click: ${JSON.stringify(
          {
            beforeReadAt: before.readAt,
            afterReadAt: after.readAt,
            preExistingMatchingJobs,
            afterMatchingJobs,
          },
        )}`,
      )
    }
    const freshUnitIds = new Set(currentRunJobs.map((evidence) => evidence.job.unit.id))
    const missingUnitIds = expectedUnitIds.filter((unitId) => !freshUnitIds.has(unitId))
    if (missingUnitIds.length > 0) {
      this.fail(
        `Queue jobs created by the Choose click omitted playlist units: ${JSON.stringify({
          docId,
          notebookId,
          expectedUnitIds,
          missingUnitIds,
          currentRunJobs,
          preExistingMatchingJobs,
        })}`,
      )
    }

    return {
      beforeReadAt: before.readAt,
      afterReadAt: after.readAt,
      currentRunJobs,
      preExistingMatchingJobs,
      afterMatchingJobs,
    }
  }

  async reloadExtension(): Promise<void> {
    const scheduled = await this.client.evaluate(
      "setTimeout(() => browser.runtime.reload(), 0); 'reload-scheduled'",
    )
    if (scheduled !== 'reload-scheduled') {
      this.fail(`Could not schedule extension reload: ${JSON.stringify(scheduled)}`)
    }
  }

  close(): void {
    this.client.close()
  }

  private async listDocs(): Promise<ParsedSourceDoc[]> {
    let value: unknown
    try {
      const keyJson = JSON.stringify(DOCS_STORAGE_KEY)
      value = await this.client.evaluate(`(async () => {
        const got = await browser.storage.local.get(${keyJson})
        return Object.hasOwn(got, ${keyJson}) ? got[${keyJson}] : null
      })()`)
    } catch (error) {
      this.sourceDocReads.push({
        key: DOCS_STORAGE_KEY,
        ok: false,
        detail: String(error),
      })
      this.fail(`Could not read ${DOCS_STORAGE_KEY}: ${String(error)}`)
    }
    if (value === null || value === undefined) {
      this.sourceDocReads.push({
        key: DOCS_STORAGE_KEY,
        ok: true,
        rawCount: 0,
        docCount: 0,
        detail: 'storage key absent',
      })
      return []
    }
    if (!Array.isArray(value)) {
      this.sourceDocReads.push({
        key: DOCS_STORAGE_KEY,
        ok: false,
        detail: 'stored value was not an array',
      })
      this.fail(`Malformed ${DOCS_STORAGE_KEY}: ${JSON.stringify(value)}`)
    }

    let skippedMalformedRows = 0
    const byId = new Map<string, ParsedSourceDoc>()
    for (const item of value) {
      const doc = this.parseSourceDoc(item)
      if (doc === undefined) {
        skippedMalformedRows += 1
        continue
      }
      const existing = byId.get(doc.id)
      if (existing === undefined || doc.capturedAt > existing.capturedAt) byId.set(doc.id, doc)
    }
    const docs = [...byId.values()].toSorted((a, b) => b.capturedAt.localeCompare(a.capturedAt))
    this.sourceDocReads.push({
      key: DOCS_STORAGE_KEY,
      ok: true,
      rawCount: value.length,
      docCount: docs.length,
      ...(skippedMalformedRows === 0
        ? {}
        : { detail: `skipped ${skippedMalformedRows} malformed row(s)` }),
    })
    return docs
  }

  private parseSourceDoc(value: unknown): ParsedSourceDoc | undefined {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
    const doc = value as {
      id?: unknown
      kind?: unknown
      title?: unknown
      canonicalUrl?: unknown
      capturedAt?: unknown
      markdown?: unknown
      playlistVideos?: unknown
      videoDocs?: unknown
    }
    if (
      typeof doc.id !== 'string' ||
      typeof doc.kind !== 'string' ||
      typeof doc.title !== 'string' ||
      typeof doc.canonicalUrl !== 'string' ||
      typeof doc.capturedAt !== 'string' ||
      typeof doc.markdown !== 'string'
    ) {
      return undefined
    }
    if (
      doc.kind !== 'thread' &&
      doc.kind !== 'playlist' &&
      doc.kind !== 'video' &&
      doc.kind !== 'web'
    ) {
      return undefined
    }
    const playlistVideoIds =
      doc.kind === 'playlist' ? this.parsePlaylistVideoIds(doc.playlistVideos) : undefined
    const videoDocIds = doc.kind === 'playlist' ? this.parseVideoDocIds(doc.videoDocs) : undefined
    return {
      id: doc.id,
      kind: doc.kind,
      title: doc.title,
      canonicalUrl: doc.canonicalUrl,
      capturedAt: doc.capturedAt,
      markdown: doc.markdown,
      ...(playlistVideoIds === undefined ? {} : { playlistVideoIds }),
      ...(videoDocIds === undefined ? {} : { videoDocIds }),
    }
  }

  private locateCapturedSource(
    docs: readonly ParsedSourceDoc[],
    before: CapturedDocsSnapshot,
    query: { canonicalUrl: string; kind: CapturedSourceKind },
  ): { ok: true; source: CapturedSourceEvidence } | { ok: false; detail: string } {
    const matches = docs.filter(
      (doc) => doc.kind === query.kind && doc.canonicalUrl === query.canonicalUrl,
    )
    if (matches.length === 0) return { ok: false, detail: `current docs=${docs.length}, matches=0` }
    if (matches.length > 1) {
      return {
        ok: false,
        detail: `ambiguous matches=${matches.map((doc) => `${doc.id}@${doc.capturedAt}`).join(', ')}`,
      }
    }
    const match = matches[0]
    if (match === undefined) return { ok: false, detail: 'match disappeared during parse' }
    const previous = before.docs.find(
      (doc) =>
        doc.kind === query.kind && doc.canonicalUrl === query.canonicalUrl && doc.id === match.id,
    )
    if (previous !== undefined && previous.capturedAt === match.capturedAt) {
      return {
        ok: false,
        detail: `matching doc ${match.id} still has pre-click capturedAt ${match.capturedAt}`,
      }
    }
    return {
      ok: true,
      source: {
        id: match.id,
        kind: match.kind,
        title: match.title,
        canonicalUrl: match.canonicalUrl,
        capturedAt: match.capturedAt,
        ...(previous !== undefined ? { previousCapturedAt: previous.capturedAt } : {}),
        ...(match.kind === 'playlist'
          ? {
              videoCount: this.parsePlaylistVideoCount(match),
              ...(match.playlistVideoIds === undefined ? {} : { videoIds: match.playlistVideoIds }),
              ...(match.videoDocIds === undefined ? {} : { videoDocIds: match.videoDocIds }),
            }
          : {}),
      },
    }
  }

  private parsePlaylistVideoCount(source: ParsedSourceDoc): number {
    const lines = source.markdown.split(/\r?\n/)
    if (lines[0] !== '---') this.fail(`Playlist SourceDoc ${source.id} has no frontmatter block.`)
    const closingIndex = lines.findIndex((line, index) => index > 0 && line === '---')
    if (closingIndex < 0) this.fail(`Playlist SourceDoc ${source.id} has unterminated frontmatter.`)
    let parsed: number | undefined
    for (let index = 1; index < closingIndex; index += 1) {
      const line = lines[index]
      if (line === undefined) continue
      const match = /^video_count:\s*(\d+)\s*$/.exec(line)
      if (match?.[1] === undefined) continue
      parsed = Number(match[1])
    }
    if (parsed === undefined || !Number.isSafeInteger(parsed) || parsed <= 0) {
      this.fail(`Playlist SourceDoc ${source.id} has malformed video_count frontmatter.`)
    }
    return parsed
  }

  private parsePlaylistVideoIds(playlistVideos: unknown): readonly string[] | undefined {
    if (!Array.isArray(playlistVideos)) return undefined
    const videoIds: string[] = []
    for (const video of playlistVideos) {
      if (typeof video !== 'object' || video === null || Array.isArray(video)) return undefined
      const entry = video as { videoId?: unknown }
      if (typeof entry.videoId !== 'string' || !/^[A-Za-z0-9_-]{11}$/.test(entry.videoId)) {
        return undefined
      }
      videoIds.push(entry.videoId)
    }
    return videoIds
  }

  private parseVideoDocIds(videoDocs: unknown): readonly string[] | undefined {
    if (videoDocs === undefined) return undefined
    if (!Array.isArray(videoDocs)) return undefined
    const videoIds: string[] = []
    for (const video of videoDocs) {
      if (typeof video !== 'object' || video === null || Array.isArray(video)) return undefined
      const entry = video as { videoId?: unknown }
      if (typeof entry.videoId !== 'string' || !/^[A-Za-z0-9_-]{11}$/.test(entry.videoId)) {
        return undefined
      }
      videoIds.push(entry.videoId)
    }
    return videoIds
  }

  private matchQueueJobs(
    jobs: readonly QueueJobEvidence[],
    docId: string,
    notebookId: string,
  ): QueueJobEvidence[] {
    return jobs.filter(
      (job) =>
        job.docIds.includes(docId) &&
        job.unit.docId === docId &&
        job.target.notebookId === notebookId,
    )
  }

  private queueJobCandidatesForDoc(
    jobs: readonly QueueJobEvidence[],
    docId: string,
  ): readonly {
    id: string
    docIds: readonly string[]
    unitDocId: string
    notebookId: string
    status: string
    enqueuedAt?: string
    updatedAt?: string
  }[] {
    return jobs
      .filter((job) => job.docIds.includes(docId) || job.unit.docId === docId)
      .map((job) => ({
        id: job.id,
        docIds: job.docIds,
        unitDocId: job.unit.docId,
        notebookId: job.target.notebookId,
        status: job.status,
        ...(job.enqueuedAt === undefined ? {} : { enqueuedAt: job.enqueuedAt }),
        ...(job.updatedAt === undefined ? {} : { updatedAt: job.updatedAt }),
      }))
  }

  private changedQueueJobFields(
    previous: QueueJobEvidence,
    current: QueueJobEvidence,
  ): readonly string[] {
    const changedFields: string[] = []
    if (previous.status !== current.status) changedFields.push('status')
    if (previous.enqueuedAt !== current.enqueuedAt) changedFields.push('enqueuedAt')
    if (previous.updatedAt !== current.updatedAt) changedFields.push('updatedAt')
    const docIdsChanged =
      previous.docIds.length !== current.docIds.length ||
      previous.docIds.some((value, index) => value !== current.docIds[index])
    if (docIdsChanged) changedFields.push('docIds')
    if (previous.target.notebookId !== current.target.notebookId) {
      changedFields.push('target.notebookId')
    }
    if (previous.unit.kind !== current.unit.kind) changedFields.push('unit.kind')
    if (previous.unit.id !== current.unit.id) changedFields.push('unit.id')
    if (previous.unit.docId !== current.unit.docId) changedFields.push('unit.docId')
    if (previous.unit.contentHash !== current.unit.contentHash) {
      changedFields.push('unit.contentHash')
    }
    return changedFields
  }

  private async readQueueJobs(): Promise<QueueJobEvidence[]> {
    let value: unknown
    try {
      const keyJson = JSON.stringify(QUEUE_STORAGE_KEY)
      value = await this.client.evaluate(`(async () => {
        const got = await browser.storage.local.get(${keyJson})
        return Object.hasOwn(got, ${keyJson}) ? got[${keyJson}] : null
      })()`)
    } catch (error) {
      this.queueReads.push({
        key: QUEUE_STORAGE_KEY,
        ok: false,
        detail: String(error),
      })
      this.fail(`Could not read ${QUEUE_STORAGE_KEY}: ${String(error)}`)
    }
    if (value === null || value === undefined) {
      this.queueReads.push({
        key: QUEUE_STORAGE_KEY,
        ok: true,
        jobCount: 0,
        detail: 'storage key absent',
      })
      return []
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      this.queueReads.push({
        key: QUEUE_STORAGE_KEY,
        ok: false,
        detail: 'queue state was not an object',
      })
      this.fail(`Malformed ${QUEUE_STORAGE_KEY}: ${JSON.stringify(value)}`)
    }
    const queue = value as { version?: unknown; jobs?: unknown }
    if (queue.version !== 1 || !Array.isArray(queue.jobs)) {
      this.queueReads.push({
        key: QUEUE_STORAGE_KEY,
        ok: false,
        detail: 'queue version/jobs malformed',
      })
      this.fail(`Malformed ${QUEUE_STORAGE_KEY}: ${JSON.stringify(value)}`)
    }
    const jobs = queue.jobs.map((job) => this.parseQueueJob(job))
    this.queueReads.push({ key: QUEUE_STORAGE_KEY, ok: true, jobCount: jobs.length })
    return jobs
  }

  private parseQueueJob(value: unknown): QueueJobEvidence {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      this.fail(`Malformed queue job: ${JSON.stringify(value)}`)
    }
    const job = value as {
      id?: unknown
      docIds?: unknown
      status?: unknown
      target?: unknown
      unit?: unknown
      enqueuedAt?: unknown
      updatedAt?: unknown
    }
    if (
      typeof job.id !== 'string' ||
      typeof job.status !== 'string' ||
      !Array.isArray(job.docIds)
    ) {
      this.fail(`Malformed queue job: ${JSON.stringify(value)}`)
    }
    const docIds: string[] = []
    for (const docId of job.docIds) {
      if (typeof docId !== 'string')
        this.fail(`Malformed queue job docIds: ${JSON.stringify(value)}`)
      docIds.push(docId)
    }
    if (typeof job.target !== 'object' || job.target === null || Array.isArray(job.target)) {
      this.fail(`Malformed queue job target: ${JSON.stringify(value)}`)
    }
    const target = job.target as {
      notebookId?: unknown
      authuser?: unknown
      accountEmail?: unknown
    }
    if (
      typeof target.notebookId !== 'string' ||
      typeof target.authuser !== 'number' ||
      !Number.isSafeInteger(target.authuser) ||
      typeof target.accountEmail !== 'string'
    ) {
      this.fail(`Malformed queue job target: ${JSON.stringify(value)}`)
    }
    if (typeof job.unit !== 'object' || job.unit === null || Array.isArray(job.unit)) {
      this.fail(`Malformed queue job unit: ${JSON.stringify(value)}`)
    }
    const unit = job.unit as {
      kind?: unknown
      id?: unknown
      docId?: unknown
      contentHash?: unknown
    }
    if (
      typeof unit.kind !== 'string' ||
      typeof unit.id !== 'string' ||
      typeof unit.docId !== 'string' ||
      typeof unit.contentHash !== 'string'
    ) {
      this.fail(`Malformed queue job unit: ${JSON.stringify(value)}`)
    }
    return {
      id: job.id,
      docIds,
      status: job.status,
      target: {
        notebookId: target.notebookId,
        authuser: target.authuser,
        accountEmail: target.accountEmail,
      },
      unit: {
        kind: unit.kind,
        id: unit.id,
        docId: unit.docId,
        contentHash: unit.contentHash,
      },
      ...(typeof job.enqueuedAt === 'string' ? { enqueuedAt: job.enqueuedAt } : {}),
      ...(typeof job.updatedAt === 'string' ? { updatedAt: job.updatedAt } : {}),
    }
  }

  private fail(message: string): never {
    throw new Error(
      `${message}\nPorter background diagnostics: ${JSON.stringify(this.diagnostics(), null, 2)}`,
    )
  }
}

async function fetchCdpTargets(listEndpoint: URL): Promise<CdpTargetInfo[]> {
  let response: Response
  try {
    response = await fetch(listEndpoint)
  } catch (error) {
    throw new Error(`Could not fetch CDP targets from ${listEndpoint.href}: ${String(error)}`)
  }
  if (!response.ok) {
    throw new Error(
      `Could not fetch CDP targets from ${listEndpoint.href}: HTTP ${response.status}.`,
    )
  }
  return parseCdpTargets(await response.json())
}

async function manifestNameFor(target: CdpTargetInfo): Promise<string> {
  if (target.webSocketDebuggerUrl === undefined) {
    throw new Error('service worker target has no webSocketDebuggerUrl')
  }
  const client = await CdpClient.connect(target.webSocketDebuggerUrl)
  try {
    const name = await client.evaluate('browser.runtime.getManifest().name')
    if (typeof name !== 'string') {
      throw new Error(`manifest name was not a string: ${JSON.stringify(name)}`)
    }
    return name
  } finally {
    client.close()
  }
}

async function selectPorterWorker(
  cdpTarget: string,
  listEndpoint: URL,
  targets: readonly CdpTargetInfo[],
): Promise<{
  diagnostics: WorkerDiscoveryDiagnostic[]
  selected: { target: CdpTargetInfo; manifestName: typeof PORTER_MANIFEST_NAME }
}> {
  const serviceWorkers = targets.filter((target) => target.type === 'service_worker')
  const diagnostics: WorkerDiscoveryDiagnostic[] = []
  const porterWorkers: CdpTargetInfo[] = []
  for (const target of serviceWorkers) {
    const diagnostic: WorkerDiscoveryDiagnostic = {
      ...(target.id !== undefined ? { id: target.id } : {}),
      type: target.type,
      ...(target.title !== undefined ? { title: target.title } : {}),
      url: target.url,
      webSocketDebuggerUrl: target.webSocketDebuggerUrl !== undefined,
    }
    try {
      const manifestName = await manifestNameFor(target)
      diagnostic.manifestName = manifestName
      if (manifestName === PORTER_MANIFEST_NAME) porterWorkers.push(target)
    } catch (error) {
      diagnostic.error = String(error)
    }
    diagnostics.push(diagnostic)
  }

  const baseDiagnostics = {
    cdpTarget,
    listEndpoint: listEndpoint.href,
    jsonListTargetCount: targets.length,
    serviceWorkers: diagnostics,
    sourceDocReads: [],
    queueReads: [],
  }
  if (porterWorkers.length === 0) {
    throw new Error(
      `No active ${PORTER_MANIFEST_NAME} service worker target was available.\nPorter background diagnostics: ${JSON.stringify(
        baseDiagnostics,
        null,
        2,
      )}`,
    )
  }
  if (porterWorkers.length > 1) {
    throw new Error(
      `Ambiguous ${PORTER_MANIFEST_NAME} service worker targets: ${porterWorkers
        .map((target) => target.url)
        .join(', ')}.\nPorter background diagnostics: ${JSON.stringify(baseDiagnostics, null, 2)}`,
    )
  }
  const target = porterWorkers[0]
  if (target === undefined) {
    throw new Error(
      `No ${PORTER_MANIFEST_NAME} service worker survived selection.\nPorter background diagnostics: ${JSON.stringify(
        baseDiagnostics,
        null,
        2,
      )}`,
    )
  }
  return { diagnostics, selected: { target, manifestName: PORTER_MANIFEST_NAME } }
}

export async function connectPorterBackground(
  cdpTarget: string | number,
): Promise<PorterBackgroundConnection> {
  const listEndpoint = resolveCdpListEndpoint(cdpTarget)
  const targets = await fetchCdpTargets(listEndpoint)
  const { diagnostics, selected } = await selectPorterWorker(
    String(cdpTarget),
    listEndpoint,
    targets,
  )
  if (selected.target.webSocketDebuggerUrl === undefined) {
    throw new Error(`Selected ${PORTER_MANIFEST_NAME} worker has no websocket endpoint.`)
  }
  const client = await CdpClient.connect(selected.target.webSocketDebuggerUrl)
  return new PorterBackgroundEvidence(
    String(cdpTarget),
    listEndpoint.href,
    targets.length,
    diagnostics,
    {
      ...(selected.target.id !== undefined ? { id: selected.target.id } : {}),
      url: selected.target.url,
      manifestName: selected.manifestName,
    },
    client,
  )
}
