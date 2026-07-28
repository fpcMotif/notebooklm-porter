import { Effect, Result } from 'effect'
import { useEffect, useState } from 'preact/hooks'
import { AccountPicker } from '../../components/AccountPicker'
import { CaptureButton } from '../../components/CaptureButton'
import { ConsolePanel } from '../../components/ConsolePanel'
import { DebugPanel } from '../../components/DebugPanel'
import { DocList } from '../../components/DocList'
import { ChevronRightIcon } from '../../components/icons'
import { NotebookPicker } from '../../components/NotebookPicker'
import { accountBindingFor, notebookTargetFor } from '../../core/accounts/ownership'
import { Tabs } from '../../core/fx/services'
import { popupRuntime } from '../../core/fx/runtime-popup'
import { PorterClient } from '../../core/messaging'
import { summarizeQueue } from '../../core/queue/queue'
import { useAction } from './useAction'
import { useNotebookWorkspace } from './useNotebookWorkspace'
import { usePopupRefresh } from './usePopupRefresh'

/**
 * Popup: detect what the active tab offers, one-click capture, then a
 * queue of captured docs with export / ingest actions.
 *
 * TODO(codegen): full UI per docs/superpowers/specs design §Popup.
 */

export function App() {
  const [enrichTranscripts, setEnrichTranscripts] = useState(false)
  const [backupResult, setBackupResult] = useState<{ text: string; isError: boolean } | undefined>()
  const [exportVaultResult, setExportVaultResult] = useState<
    { text: string; isError: boolean } | undefined
  >()
  const [ingestError, setIngestError] = useState<string | undefined>()
  const [watchError, setWatchError] = useState<string | undefined>()
  const { controller: notebookWorkspace, snapshot: workspaceState } = useNotebookWorkspace()
  const { coordinator: popupRefresh, snapshot: refreshState } = usePopupRefresh(notebookWorkspace)
  const { docs, capturable, canEnrichTranscripts, watches } = refreshState
  const {
    settings,
    notebooks,
    selectedNotebookId,
    newNotebookTitle,
    error: notebooksError,
    driveError,
    pending: notebookPending,
    sourceConsole,
    stickyPreselected,
    pendingAccountSwitch,
  } = workspaceState
  const accountBusy =
    notebookPending.bootstrap || notebookPending.discover || notebookPending.switchAccount
  const consoleBusy = sourceConsole.pending !== undefined
  const controlsDisabled = accountBusy || notebookPending.create || consoleBusy
  const selectedNotebookTarget = notebookTargetFor(settings, selectedNotebookId)
  const currentAccountBinding = accountBindingFor(settings)
  const queueSummary =
    refreshState.queue === undefined ? undefined : summarizeQueue(refreshState.queue)

  useEffect(() => {
    void popupRuntime.runPromise(popupRefresh.refresh())
  }, [popupRefresh])

  useEffect(() => {
    if (!canEnrichTranscripts) setEnrichTranscripts(false)
  }, [canEnrichTranscripts])

  // Sticky routing (§routing/sticky): when the staged docs' remembered target
  // lives on a different, still-known account, switch to it so its notebook can
  // be preselected. The controller only raises this while the user hasn't taken
  // manual control and no account operation is in flight, so it self-clears.
  useEffect(() => {
    if (pendingAccountSwitch === undefined) return
    void popupRuntime.runPromise(notebookWorkspace.switchAccount(pendingAccountSwitch))
  }, [pendingAccountSwitch, notebookWorkspace])

  const captureAction = useAction<[]>(() =>
    Effect.gen(function* () {
      const client = yield* PorterClient
      const tabs = yield* Tabs
      const tab = yield* tabs.activeTab()
      if (!tab.id || !tab.url) return
      const result = yield* Effect.result(
        client.request({
          type: 'porter/capture-url',
          url: tab.url,
          tabId: tab.id,
          ...(enrichTranscripts ? { options: { enrichTranscripts: true as const } } : {}),
        }),
      )
      yield* popupRefresh.refresh()
      if (Result.isFailure(result)) return yield* Effect.fail(result.failure)
    }),
  )

  const ingestAction = useAction<[string[]]>((docIds) =>
    Effect.gen(function* () {
      if (selectedNotebookTarget === undefined) return
      setIngestError(undefined)
      const client = yield* PorterClient
      const result = yield* Effect.result(
        client.request({
          type: 'porter/queue-enqueue',
          docIds,
          target: selectedNotebookTarget,
        }),
      )
      if (Result.isFailure(result)) {
        setIngestError(result.failure.reason)
        return
      }
      popupRefresh.acceptQueueSnapshot(result.success.queue)
    }),
  )

  const retryQueueAction = useAction<[string[]]>((jobIds) =>
    Effect.gen(function* () {
      const client = yield* PorterClient
      const result = yield* Effect.result(client.request({ type: 'porter/queue-retry', jobIds }))
      if (Result.isFailure(result)) {
        setIngestError(result.failure.reason)
        return
      }
      setIngestError(undefined)
      popupRefresh.acceptQueueSnapshot(result.success.queue)
    }),
  )

  const watchAction = useAction<[string]>((docId) =>
    Effect.gen(function* () {
      if (selectedNotebookTarget === undefined) return
      setWatchError(undefined)
      const client = yield* PorterClient
      const result = yield* Effect.result(
        client.request({ type: 'porter/watch-create', docId, target: selectedNotebookTarget }),
      )
      if (Result.isFailure(result)) {
        setWatchError(result.failure.reason)
        return
      }
      popupRefresh.acceptWatches(result.success.watches)
    }),
  )

  const unwatchAction = useAction<[string]>((watchId) =>
    Effect.gen(function* () {
      setWatchError(undefined)
      const client = yield* PorterClient
      const result = yield* Effect.result(client.request({ type: 'porter/watch-remove', watchId }))
      if (Result.isFailure(result)) {
        setWatchError(result.failure.reason)
        return
      }
      popupRefresh.acceptWatches(result.success.watches)
    }),
  )

  // `porter/delete-doc` has always existed in the background; without a control
  // the queue only ever grew, and every past capture was re-sent on each ingest.
  const removeDocAction = useAction<[string]>((docId) =>
    Effect.gen(function* () {
      const client = yield* PorterClient
      const result = yield* Effect.result(client.request({ type: 'porter/delete-doc', docId }))
      yield* popupRefresh.refresh()
      if (Result.isFailure(result)) return yield* Effect.fail(result.failure)
    }),
  )

  const backupAction = useAction<[]>(() =>
    Effect.gen(function* () {
      setBackupResult(undefined)
      const client = yield* PorterClient
      const result = yield* Effect.result(
        client.request({ type: 'porter/backup-drive', docIds: docs.map((doc) => doc.id) }),
      )
      if (Result.isFailure(result)) {
        setBackupResult({ text: result.failure.reason, isError: true })
        return
      }
      const outcomes = result.success.backup
      const failed = outcomes.find((o) => !o.ok)
      const okCount = outcomes.filter((o) => o.ok).length
      setBackupResult(
        failed
          ? { text: failed.error ?? 'Backup failed', isError: true }
          : { text: `${okCount} backed up to Drive`, isError: false },
      )
    }),
  )

  const exportVaultAction = useAction<[]>(() =>
    Effect.gen(function* () {
      setExportVaultResult(undefined)
      const client = yield* PorterClient
      const result = yield* Effect.result(
        client.request({ type: 'porter/export-vault', docIds: docs.map((doc) => doc.id) }),
      )
      if (Result.isFailure(result)) {
        setExportVaultResult({ text: result.failure.reason, isError: true })
        return
      }
      setExportVaultResult({
        text: `${docs.length} doc${docs.length === 1 ? '' : 's'} exported to Downloads/NotebookLM Porter`,
        isError: false,
      })
    }),
  )

  function selectAccount(authuser: number) {
    return popupRuntime.runPromise(notebookWorkspace.switchAccount(authuser))
  }

  function updateDriveClientId(driveClientId: string) {
    return popupRuntime.runPromise(notebookWorkspace.updateDriveClientId(driveClientId))
  }

  function updateAutoExportVault(autoExportVault: boolean) {
    return popupRuntime.runPromise(notebookWorkspace.updateAutoExportVault(autoExportVault))
  }

  function updateConvexUrl(convexUrl: string) {
    return popupRuntime.runPromise(notebookWorkspace.updateConvexUrl(convexUrl))
  }

  return (
    <div class="px-4 pb-4 pt-3">
      <div class="zone flex items-center justify-between gap-3">
        <h1 class="wordmark shrink-0">NotebookLM Porter</h1>
        <AccountPicker
          settings={settings}
          controlsDisabled={controlsDisabled}
          discoverBusy={notebookPending.discover}
          onSelectAccount={(authuser) => {
            notebookWorkspace.markManualTarget()
            void selectAccount(authuser)
          }}
          onFindAccounts={() => void popupRuntime.runPromise(notebookWorkspace.discoverAccounts())}
        />
      </div>
      {notebooksError && (
        <p
          class="status-text mb-3 line-clamp-3"
          data-tone="error"
          role="status"
          title={notebooksError}
        >
          {notebooksError}
        </p>
      )}
      <div class="zone">
        <CaptureButton
          capturable={capturable}
          canEnrichTranscripts={canEnrichTranscripts}
          enrichTranscripts={enrichTranscripts}
          onEnrichChange={setEnrichTranscripts}
          busy={captureAction.busy}
          error={captureAction.error}
          onCapture={() => captureAction.run()}
        />
      </div>
      {docs.length > 0 && (
        <div class="zone">
          <DocList
            docs={docs}
            watches={watches}
            notebooks={notebooks}
            selectedNotebookTarget={selectedNotebookTarget}
            currentAccountBinding={currentAccountBinding}
            accountBusy={accountBusy}
            watchBusy={watchAction.busy}
            unwatchBusy={unwatchAction.busy}
            watchError={watchError}
            onWatch={(docId) => watchAction.run(docId)}
            onUnwatch={(watchId) => unwatchAction.run(watchId)}
            removeBusy={removeDocAction.busy}
            onRemove={(docId) => removeDocAction.run(docId)}
          />
        </div>
      )}
      {docs.length > 0 && (
        <div class="zone">
          <NotebookPicker
            hasAccounts={settings.accounts.length > 0}
            notebooks={notebooks}
            selectedNotebookId={selectedNotebookId}
            stickyPreselected={stickyPreselected}
            hasSelectedTarget={selectedNotebookTarget !== undefined}
            onSelectNotebook={(id) => notebookWorkspace.selectNotebook(id)}
            controlsDisabled={controlsDisabled}
            refreshBusy={notebookPending.refresh}
            onRefresh={() => void popupRuntime.runPromise(notebookWorkspace.refreshNotebooks())}
            newNotebookTitle={newNotebookTitle}
            onNewNotebookTitleChange={(value) => notebookWorkspace.editNewNotebookTitle(value)}
            createBusy={notebookPending.create}
            onCreate={() => void popupRuntime.runPromise(notebookWorkspace.createNotebook())}
            ingestBusy={ingestAction.busy}
            onIngest={() => ingestAction.run(docs.map((doc) => doc.id))}
            queueSummary={queueSummary}
            ingestError={ingestError}
            retryBusy={retryQueueAction.busy}
            onRetry={() => retryQueueAction.run(queueSummary?.retryJobIds ?? [])}
            backupBusy={backupAction.busy}
            onBackup={() => backupAction.run()}
            backupResult={backupResult}
            exportVaultBusy={exportVaultAction.busy}
            onExportVault={() => exportVaultAction.run()}
            exportVaultResult={exportVaultResult}
          />
        </div>
      )}
      <ConsolePanel
        hasAccounts={settings.accounts.length > 0}
        notebooks={notebooks}
        selectedNotebookId={selectedNotebookId}
        onSelectNotebook={(id) => notebookWorkspace.selectNotebook(id)}
        accountBusy={accountBusy}
        pending={notebookPending}
        sourceConsole={sourceConsole}
        onLoadNotebooks={() => void popupRuntime.runPromise(notebookWorkspace.refreshNotebooks())}
        onScan={() => void popupRuntime.runPromise(notebookWorkspace.scanSourceConsole())}
        onDedupe={() => void popupRuntime.runPromise(notebookWorkspace.removeSourceDuplicates())}
        onRetrySource={(sourceId) =>
          void popupRuntime.runPromise(notebookWorkspace.retrySource(sourceId))
        }
      />
      <details class="section">
        <summary class="section-summary">
          <ChevronRightIcon class="section-chevron" />
          Settings
        </summary>
        <div class="section-body">
          <label class="field-label mb-1 block" for="drive-client-id">
            Drive OAuth Client ID
          </label>
          <input
            id="drive-client-id"
            type="text"
            class="input w-full"
            value={settings.driveClientId ?? ''}
            onInput={(e) => void updateDriveClientId(e.currentTarget.value)}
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
              checked={settings.autoExportVault}
              onChange={(e) => void updateAutoExportVault(e.currentTarget.checked)}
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
            value={settings.convexUrl ?? ''}
            onInput={(e) => void updateConvexUrl(e.currentTarget.value)}
          />
          <p class="caption mt-1">
            Optional: enables remote selector/RPC profiles and cloud-mirrored state (https URL,
            takes effect on the next background start). Leave empty to stay fully local.
          </p>
        </div>
      </details>
      <DebugPanel />
    </div>
  )
}
