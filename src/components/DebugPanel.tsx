import { Effect, Result } from 'effect'
import { useState } from 'preact/hooks'
import { filterDebugEntries, type DebugEntry, type DebugLevel } from '../core/debug'
import { popupRuntime } from '../core/fx/runtime-popup'
import { PorterClient } from '../core/messaging'
import { ChevronRightIcon, DownloadIcon, RefreshIcon } from './icons'

function levelToneClass(level: DebugLevel | undefined): string {
  if (level === 'error') return 'text-destructive-text'
  if (level === 'warn') return 'text-warning-text'
  return 'text-muted-foreground'
}

function formatDebugTime(iso: string): string {
  const parsed = new Date(iso)
  return Number.isNaN(parsed.getTime()) ? iso : parsed.toLocaleTimeString()
}

async function clearDebugLog() {
  await popupRuntime.runPromise(
    Effect.catchTag(
      Effect.gen(function* () {
        const client = yield* PorterClient
        yield* client.request({ type: 'porter/debug-clear' })
      }),
      'IpcError',
      () => Effect.succeed(undefined),
    ),
  )
}

/** Self-contained: owns its own fetch/filter/copy state, no data from a parent. */
export function DebugPanel() {
  const [debugCopyStatus, setDebugCopyStatus] = useState<string | undefined>()
  const [debugEntries, setDebugEntries] = useState<DebugEntry[]>([])
  const [debugQuery, setDebugQuery] = useState('')
  const [debugLevel, setDebugLevel] = useState<'all' | DebugLevel>('all')
  const [debugLoading, setDebugLoading] = useState(false)

  function flashDebugStatus(text: string) {
    setDebugCopyStatus(text)
    setTimeout(() => setDebugCopyStatus(undefined), 2000)
  }

  async function fetchDebugEntries(): Promise<DebugEntry[] | undefined> {
    setDebugLoading(true)
    try {
      const result = await popupRuntime.runPromise(
        Effect.result(
          Effect.gen(function* () {
            const client = yield* PorterClient
            const { debugLog } = yield* client.request({ type: 'porter/debug-log' })
            return debugLog
          }),
        ),
      )
      if (Result.isFailure(result)) {
        flashDebugStatus(result.failure.reason)
        return undefined
      }
      setDebugEntries(result.success)
      return result.success
    } finally {
      setDebugLoading(false)
    }
  }

  async function copyDebugLog() {
    const entries = await fetchDebugEntries()
    if (entries === undefined) return
    await navigator.clipboard.writeText(JSON.stringify(entries, null, 2))
    flashDebugStatus(`copied (${entries.length} entries)`)
  }

  async function downloadDebugLog() {
    const entries = await fetchDebugEntries()
    if (entries === undefined) return
    const blob = new Blob([JSON.stringify(entries, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `porter-debug-${new Date().toISOString().replace(/[:.]/g, '-')}.json`
    anchor.click()
    URL.revokeObjectURL(url)
    flashDebugStatus(`downloaded (${entries.length})`)
  }

  async function resetDebugLog() {
    await clearDebugLog()
    setDebugEntries([])
    flashDebugStatus('cleared')
  }

  const filteredDebugEntries = filterDebugEntries(debugEntries, debugQuery, debugLevel)

  return (
    <details
      class="section"
      onToggle={(e) => {
        if (e.currentTarget.open && debugEntries.length === 0) void fetchDebugEntries()
      }}
    >
      <summary class="section-summary">
        <ChevronRightIcon class="section-chevron" />
        Debug log
      </summary>
      <div class="section-body">
        <div class="mb-2 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            class="btn btn-sm btn-outline"
            disabled={debugLoading}
            onClick={() => void fetchDebugEntries()}
          >
            {debugLoading ? (
              <>
                <span class="spinner" />
                Loading…
              </>
            ) : (
              <>
                <RefreshIcon size={12} />
                Refresh
              </>
            )}
          </button>
          <button type="button" class="btn btn-sm btn-outline" onClick={() => void copyDebugLog()}>
            Copy
          </button>
          <button
            type="button"
            class="btn btn-sm btn-outline"
            onClick={() => void downloadDebugLog()}
          >
            <DownloadIcon size={12} />
            Download
          </button>
          <button
            type="button"
            class="btn-link btn-link-destructive"
            onClick={() => void resetDebugLog()}
          >
            Clear
          </button>
        </div>
        {debugCopyStatus && (
          <p class="status-text mb-2" data-tone="neutral" role="status">
            {debugCopyStatus}
          </p>
        )}
        <div class="mb-2 flex items-center gap-1.5">
          <input
            aria-label="Filter debug log"
            type="text"
            class="input flex-1"
            placeholder="Filter scope / msg / data…"
            value={debugQuery}
            onInput={(e) => setDebugQuery(e.currentTarget.value)}
          />
          <select
            aria-label="Debug level"
            class="select"
            value={debugLevel}
            onChange={(e) => setDebugLevel(e.currentTarget.value as 'all' | DebugLevel)}
          >
            <option value="all">all</option>
            <option value="info">info</option>
            <option value="warn">warn</option>
            <option value="error">error</option>
          </select>
        </div>
        {debugEntries.length === 0 ? (
          <p class="caption">
            {debugLoading ? 'Loading…' : 'No debug entries yet — refresh after an action.'}
          </p>
        ) : (
          <>
            <p class="caption mb-1">
              <span class="num">{filteredDebugEntries.length}</span> /{' '}
              <span class="num">{debugEntries.length}</span> entries
            </p>
            <ol class="card max-h-64 overflow-y-auto font-mono">
              {filteredDebugEntries.map((entry) => (
                <li
                  key={`${entry.t}-${entry.scope}-${entry.msg}-${entry.run ?? ''}`}
                  class="q-row flex-col items-stretch gap-0.5 px-2.5 py-1.5"
                >
                  <div class="flex flex-wrap items-baseline gap-1.5">
                    <span
                      class={`w-8 shrink-0 text-[10px] font-semibold uppercase ${levelToneClass(entry.level)}`}
                    >
                      {entry.level ?? 'info'}
                    </span>
                    <span class="num text-[10px] text-muted-foreground">
                      {formatDebugTime(entry.t)}
                    </span>
                    <span class="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                      {entry.scope}
                    </span>
                    <span class="text-[11px] text-foreground">{entry.msg}</span>
                    {entry.elapsedMs !== undefined && (
                      <span class="num text-[10px] text-muted-foreground">{entry.elapsedMs}ms</span>
                    )}
                    {entry.run !== undefined && (
                      <span class="text-[10px] text-muted-foreground">·{entry.run}</span>
                    )}
                  </div>
                  {entry.data !== undefined && (
                    <pre class="overflow-x-auto whitespace-pre-wrap break-all text-[10px] leading-tight text-muted-foreground">
                      {JSON.stringify(entry.data)}
                    </pre>
                  )}
                </li>
              ))}
            </ol>
          </>
        )}
      </div>
    </details>
  )
}
