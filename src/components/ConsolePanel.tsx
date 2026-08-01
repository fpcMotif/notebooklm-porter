import type { NotebookMeta } from '../core/notebooks/model'
import type { NotebookWorkspacePending, SourceConsoleSnapshot } from '../core/notebooks/workspace'
import { ChevronRightIcon } from './icons'

export interface ConsolePanelProps {
  hasAccounts: boolean
  notebooks: readonly NotebookMeta[]
  selectedNotebookId: string
  onSelectNotebook: (id: string) => void
  accountBusy: boolean
  pending: NotebookWorkspacePending
  sourceConsole: SourceConsoleSnapshot
  onLoadNotebooks: () => void
  onScan: () => void
  onDedupe: () => void
  onRetrySource: (sourceId: string) => void
}

/** Scan a notebook for duplicate/failed sources and let the user clean them up. */
export function ConsolePanel({
  hasAccounts,
  notebooks,
  selectedNotebookId,
  onSelectNotebook,
  accountBusy,
  pending,
  sourceConsole,
  onLoadNotebooks,
  onScan,
  onDedupe,
  onRetrySource,
}: ConsolePanelProps) {
  const consoleBusy = sourceConsole.pending !== undefined
  const controlsDisabled = accountBusy || pending.create || consoleBusy

  return (
    <details
      class="section"
      onToggle={(e) => {
        if (e.currentTarget.open && notebooks.length === 0 && hasAccounts) onLoadNotebooks()
      }}
    >
      <summary class="section-summary">
        <ChevronRightIcon class="section-chevron" />
        Manage notebook sources
      </summary>
      <div class="section-body">
        <p class="caption mb-2">
          Scan a NotebookLM notebook for duplicate sources and failed loads, then remove or retry
          them.
        </p>
        {!hasAccounts ? (
          <p class="caption">Find your NotebookLM accounts first — use “Find accounts” above.</p>
        ) : (
          <>
            <div class="flex items-center gap-2">
              <select
                aria-label="Notebook to manage"
                class="select min-w-0 flex-1"
                value={selectedNotebookId}
                disabled={controlsDisabled}
                onChange={(e) => onSelectNotebook(e.currentTarget.value)}
              >
                <option value="" disabled selected={selectedNotebookId === ''}>
                  Choose a notebook…
                </option>
                {notebooks.map((notebook) => (
                  <option key={notebook.id} value={notebook.id}>
                    {notebook.title}
                  </option>
                ))}
              </select>
              <button
                type="button"
                class="btn btn-outline"
                disabled={
                  consoleBusy ||
                  accountBusy ||
                  pending.refresh ||
                  pending.create ||
                  selectedNotebookId === ''
                }
                onClick={onScan}
              >
                {sourceConsole.pending === 'scan' && <span class="spinner" />}
                {sourceConsole.pending === 'scan' ? 'Scanning…' : 'Scan'}
              </button>
            </div>
            {sourceConsole.status && (
              <p class="status-text" data-tone="neutral" role="status">
                {sourceConsole.status}
              </p>
            )}
            {sourceConsole.scan && (
              <div class="mt-2 space-y-2">
                <p class="caption">
                  <span class="num">{sourceConsole.scan.sources.length}</span> sources ·{' '}
                  <span class="num">{sourceConsole.scan.duplicateCount}</span> duplicate
                  {sourceConsole.scan.duplicateCount === 1 ? '' : 's'} ·{' '}
                  <span class="num">{sourceConsole.scan.failed.length}</span> failed
                </p>
                {sourceConsole.scan.duplicateCount > 0 && (
                  <button
                    type="button"
                    class="btn btn-destructive w-full"
                    disabled={consoleBusy || accountBusy}
                    onClick={onDedupe}
                  >
                    {sourceConsole.pending === 'dedupe' && <span class="spinner" />}
                    {sourceConsole.pending === 'dedupe'
                      ? 'Removing…'
                      : `Remove ${sourceConsole.scan.duplicateCount} duplicate${sourceConsole.scan.duplicateCount === 1 ? '' : 's'}`}
                  </button>
                )}
                {sourceConsole.scan.duplicateGroups.map((group) => (
                  <div key={group.key} class="card p-2 text-xs">
                    <div class="text-xs font-medium">Keep: {group.keep.title}</div>
                    <div class="caption">
                      Remove {group.remove.length}: {group.remove.map((s) => s.title).join(', ')}
                    </div>
                  </div>
                ))}
                {sourceConsole.scan.failed.map((diagnosis) => (
                  <div key={diagnosis.source.id} class="card p-2 text-xs">
                    <div class="text-xs font-medium text-destructive-text">
                      {diagnosis.source.title}
                    </div>
                    <div class="caption">{diagnosis.reason}</div>
                    {diagnosis.retry === 'refresh' && (
                      <button
                        type="button"
                        class="btn-link mt-1"
                        disabled={consoleBusy || accountBusy}
                        onClick={() => onRetrySource(diagnosis.source.id)}
                      >
                        {sourceConsole.pending === 'retry' && <span class="spinner" />}
                        {sourceConsole.pending === 'retry' ? 'Retrying…' : 'Retry load'}
                      </button>
                    )}
                  </div>
                ))}
                {sourceConsole.scan.duplicateCount === 0 &&
                  sourceConsole.scan.failed.length === 0 && (
                    <p class="caption">No duplicate or failed sources found.</p>
                  )}
              </div>
            )}
          </>
        )}
      </div>
    </details>
  )
}
