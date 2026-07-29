import { DownloadIcon, RefreshIcon } from './icons'
import type { NotebookMeta } from '../core/notebooks/model'
import type { QueueSummary } from '../core/queue/queue'

interface BackupResult {
  text: string
  isError: boolean
}

interface ExportVaultResult {
  text: string
  isError: boolean
}

interface NotebookPickerProps {
  hasAccounts: boolean
  notebooks: readonly NotebookMeta[]
  selectedNotebookId: string
  /** The selection is a remembered sticky route the user hasn't overridden — shows the "remembered" hint. */
  stickyPreselected: boolean
  hasSelectedTarget: boolean
  onSelectNotebook: (id: string) => void
  controlsDisabled: boolean
  refreshBusy: boolean
  onRefresh: () => void
  newNotebookTitle: string
  onNewNotebookTitleChange: (value: string) => void
  createBusy: boolean
  onCreate: () => void
  ingestBusy: boolean
  onIngest: () => void
  queueSummary: QueueSummary | undefined
  ingestError: string | undefined
  retryBusy: boolean
  onRetry: () => void
  backupBusy: boolean
  onBackup: () => void
  backupResult: BackupResult | undefined
  exportVaultBusy: boolean
  onExportVault: () => void
  exportVaultResult: ExportVaultResult | undefined
}

/** Pick (or create) a notebook target, send captured docs to it, and back them up to Drive or export them as an Obsidian vault. */
export function NotebookPicker({
  hasAccounts,
  notebooks,
  selectedNotebookId,
  stickyPreselected,
  hasSelectedTarget,
  onSelectNotebook,
  controlsDisabled,
  refreshBusy,
  onRefresh,
  newNotebookTitle,
  onNewNotebookTitleChange,
  createBusy,
  onCreate,
  ingestBusy,
  onIngest,
  queueSummary,
  ingestError,
  retryBusy,
  onRetry,
  backupBusy,
  onBackup,
  backupResult,
  exportVaultBusy,
  onExportVault,
  exportVaultResult,
}: NotebookPickerProps) {
  const queueToneIsError =
    ingestError !== undefined || (queueSummary?.failed ?? 0) > 0 || (queueSummary?.blocked ?? 0) > 0

  return (
    <>
      {hasAccounts && (
        <label class="field-label mb-1.5 block" for="notebook-select">
          Notebook
        </label>
      )}
      {hasAccounts && (
        <div class="flex items-center gap-2">
          <select
            id="notebook-select"
            aria-label="NotebookLM notebook"
            class="select min-w-0 flex-1"
            value={selectedNotebookId}
            disabled={controlsDisabled}
            onChange={(e) => onSelectNotebook(e.currentTarget.value)}
          >
            {/* Chrome won't auto-select a disabled option, so without an explicit
                `selected` the picker renders blank whenever nothing is chosen. */}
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
            class="btn-icon"
            aria-label={refreshBusy ? 'Loading…' : 'Refresh notebooks'}
            disabled={controlsDisabled || refreshBusy}
            onClick={onRefresh}
          >
            {refreshBusy ? <span class="spinner" /> : <RefreshIcon />}
          </button>
        </div>
      )}
      {hasAccounts && stickyPreselected && (
        <p class="caption mt-1">Remembered from last time — pick another to change it.</p>
      )}
      {hasAccounts && (
        <div class="mt-2 flex items-center gap-2">
          <input
            aria-label="New notebook title"
            type="text"
            class="input flex-1"
            placeholder="New notebook title…"
            value={newNotebookTitle}
            onInput={(e) => onNewNotebookTitleChange(e.currentTarget.value)}
          />
          <button
            type="button"
            class="btn btn-outline"
            disabled={
              controlsDisabled || refreshBusy || createBusy || newNotebookTitle.trim() === ''
            }
            onClick={onCreate}
          >
            {createBusy ? 'Creating…' : 'Create'}
          </button>
        </div>
      )}
      {/* Without an account there is no destination, so a permanently disabled
          primary button would be the only thing here — say what's missing instead. */}
      {hasAccounts ? (
        <button
          type="button"
          class="btn btn-primary btn-lg mt-3 w-full"
          disabled={controlsDisabled || ingestBusy || !hasSelectedTarget}
          onClick={onIngest}
        >
          {ingestBusy && <span class="spinner" />}
          {ingestBusy ? 'Sending…' : 'Send to NotebookLM'}
        </button>
      ) : (
        <p class="caption">
          Connect a NotebookLM account with “Find accounts” above to send these sources. You can
          still back them up or export them.
        </p>
      )}
      {(queueSummary !== undefined || ingestError !== undefined) && (
        <div class="status-text" data-tone={queueToneIsError ? 'error' : 'neutral'} role="status">
          {queueSummary !== undefined && (
            <p>
              <span class="num">{queueSummary.queued}</span> queued; continues in background
              {queueSummary.failed > 0 && (
                <>
                  {' · '}
                  <span class="num">{queueSummary.failed}</span> failed
                </>
              )}
              {queueSummary.uncertain > 0 && (
                <>
                  {' · '}
                  <span class="num">{queueSummary.uncertain}</span> need review
                </>
              )}
              {queueSummary.blocked > 0 && (
                <>
                  {' · '}
                  <span class="num">{queueSummary.blocked}</span> need a new target
                </>
              )}
            </p>
          )}
          {(ingestError ?? queueSummary?.error) !== undefined && (
            <p class="line-clamp-3" title={ingestError ?? queueSummary?.error}>
              {ingestError ?? queueSummary?.error}
            </p>
          )}
          {(queueSummary?.retryJobIds.length ?? 0) > 0 && (
            <button
              type="button"
              class="btn btn-outline btn-sm mt-1"
              disabled={retryBusy}
              onClick={onRetry}
            >
              {queueSummary?.uncertain !== 0 ? 'Retry anyway' : 'Retry failed'}
            </button>
          )}
        </div>
      )}
      <div class="mt-3 grid grid-cols-2 gap-2">
        <button type="button" class="btn btn-outline" disabled={backupBusy} onClick={onBackup}>
          {backupBusy && <span class="spinner" />}
          {backupBusy ? 'Backing up…' : 'Back up to Drive'}
        </button>
        <button
          type="button"
          class="btn btn-outline"
          title="Markdown tree for Obsidian"
          disabled={exportVaultBusy}
          onClick={onExportVault}
        >
          {exportVaultBusy ? <span class="spinner" /> : <DownloadIcon size={12} />}
          {exportVaultBusy ? 'Exporting…' : 'Export vault'}
        </button>
      </div>
      {backupResult && (
        <p class="status-text" data-tone={backupResult.isError ? 'error' : 'success'} role="status">
          {backupResult.text}
        </p>
      )}
      {exportVaultResult && (
        <p
          class="status-text"
          data-tone={exportVaultResult.isError ? 'error' : 'success'}
          role="status"
        >
          {exportVaultResult.text}
        </p>
      )}
    </>
  )
}
