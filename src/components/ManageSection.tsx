import type { QueueSummary } from '../core/queue/queue'
import { ConsolePanel, type ConsolePanelProps } from './ConsolePanel'
import { DebugPanel } from './DebugPanel'
import { ChevronRightIcon, DownloadIcon } from './icons'

interface ActionResult {
  text: string
  isError: boolean
}

interface ManageSectionProps {
  // Delivery queue: pending/processing/failed sends and their retry. A send
  // that fails outright surfaces through the popup's existing top-level
  // error banner (the same one createNotebook/list/discover already use) —
  // this block is steady-state tracking, not the immediate failure path.
  queueSummary: QueueSummary | undefined
  retryError: string | undefined
  retryBusy: boolean
  onRetry: () => void
  // Source Console: scan a notebook for duplicate/failed sources. Passed
  // through to ConsolePanel as-is, bundled so this component doesn't have to
  // re-declare its whole prop list.
  consolePanelProps: ConsolePanelProps
  // Backup / export.
  backupBusy: boolean
  onBackup: () => void
  backupResult: ActionResult | undefined
  exportVaultBusy: boolean
  onExportVault: () => void
  exportVaultResult: ActionResult | undefined
  // Settings.
  driveClientId: string | undefined
  driveError: string | undefined
  onUpdateDriveClientId: (value: string) => void
  autoExportVault: boolean
  onUpdateAutoExportVault: (value: boolean) => void
  convexUrl: string | undefined
  onUpdateConvexUrl: (value: string) => void
}

/**
 * Everything that isn't "add the current page": delivery status, notebook
 * source cleanup, backup/export, settings, and the debug log. Collapsed by
 * default so the default view stays a dropdown and a button.
 */
export function ManageSection({
  queueSummary,
  retryError,
  retryBusy,
  onRetry,
  consolePanelProps,
  backupBusy,
  onBackup,
  backupResult,
  exportVaultBusy,
  onExportVault,
  exportVaultResult,
  driveClientId,
  driveError,
  onUpdateDriveClientId,
  autoExportVault,
  onUpdateAutoExportVault,
  convexUrl,
  onUpdateConvexUrl,
}: ManageSectionProps) {
  const queueToneIsError = (queueSummary?.failed ?? 0) > 0 || (queueSummary?.blocked ?? 0) > 0

  return (
    <details class="section">
      <summary class="section-summary">
        <ChevronRightIcon class="section-chevron" />
        Manage
      </summary>
      <div class="section-body">
        {queueSummary !== undefined ? (
          <div class="status-text" data-tone={queueToneIsError ? 'error' : 'neutral'} role="status">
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
            {(retryError ?? queueSummary.error) !== undefined && (
              <p class="line-clamp-3" title={retryError ?? queueSummary.error}>
                {retryError ?? queueSummary.error}
              </p>
            )}
            {queueSummary.retryJobIds.length > 0 && (
              <button
                type="button"
                class="btn btn-outline btn-sm mt-1"
                disabled={retryBusy}
                onClick={onRetry}
              >
                {queueSummary.uncertain !== 0 ? 'Retry anyway' : 'Retry failed'}
              </button>
            )}
          </div>
        ) : (
          <p class="caption">Nothing pending — sends show up here while they're in flight.</p>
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
          <p
            class="status-text"
            data-tone={backupResult.isError ? 'error' : 'success'}
            role="status"
          >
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

        <hr class="my-3 border-border" />

        <label class="field-label mb-1 block" for="drive-client-id">
          Drive OAuth Client ID
        </label>
        <input
          id="drive-client-id"
          type="text"
          class="input w-full"
          value={driveClientId ?? ''}
          onInput={(e) => onUpdateDriveClientId(e.currentTarget.value)}
        />
        {driveError && (
          <p class="status-text" data-tone="error" role="status">
            {driveError}
          </p>
        )}
        <p class="caption mt-1">OAuth client (Chrome Extension type) from Google Cloud Console</p>
        <label class="caption mt-3 flex cursor-pointer items-start gap-2">
          <input
            type="checkbox"
            class="checkbox mt-0.5"
            checked={autoExportVault}
            onChange={(e) => onUpdateAutoExportVault(e.currentTarget.checked)}
          />
          Auto-export every capture to the Obsidian vault
        </label>
        <label class="field-label mb-1 mt-3 block" for="convex-url">
          Convex deployment URL
        </label>
        <input
          id="convex-url"
          type="text"
          class="input w-full"
          placeholder="https://your-deployment.convex.cloud"
          value={convexUrl ?? ''}
          onInput={(e) => onUpdateConvexUrl(e.currentTarget.value)}
        />
        <p class="caption mt-1">
          Optional: enables remote selector/RPC profiles and cloud-mirrored state (https URL, takes
          effect on the next background start). Leave empty to stay fully local.
        </p>
      </div>

      <ConsolePanel {...consolePanelProps} />
      <DebugPanel />
    </details>
  )
}
