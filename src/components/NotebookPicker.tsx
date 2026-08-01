import { RefreshIcon } from './icons'
import type { NotebookMeta } from '../core/notebooks/model'

const NEW_NOTEBOOK_VALUE = '__new__'

interface NotebookPickerProps {
  hasAccounts: boolean
  hasDocs: boolean
  notebooks: readonly NotebookMeta[]
  selectedNotebookId: string
  /** The selection is a remembered sticky route the user hasn't overridden — shows the "remembered" hint. */
  stickyPreselected: boolean
  onSelectNotebook: (id: string) => void
  controlsDisabled: boolean
  refreshBusy: boolean
  onRefresh: () => void
  newNotebookTitle: string
  onNewNotebookTitleChange: (value: string) => void
  /** Shown (and used) as the new-notebook title until the user edits it; also what a send with nothing selected creates. */
  suggestedTitle: string
  sendBusy: boolean
  onSend: () => void
}

/**
 * The popup's default, minimized surface: Create New Notebook or Choose
 * Notebook (aligned with the YouTube watch-bar menu), then Add. Everything
 * else (queue detail, source cleanup, backup/export, settings, debug) lives
 * in the Manage section instead.
 */
export function NotebookPicker({
  hasAccounts,
  hasDocs,
  notebooks,
  selectedNotebookId,
  stickyPreselected,
  onSelectNotebook,
  controlsDisabled,
  refreshBusy,
  onRefresh,
  newNotebookTitle,
  onNewNotebookTitleChange,
  suggestedTitle,
  sendBusy,
  onSend,
}: NotebookPickerProps) {
  // Derived, not tracked separately: an empty selection — on first load, or
  // because the user picked "Create New Notebook" — always means the
  // auto-create path. Deriving this (instead of a parallel boolean) is what
  // makes it self-correct the moment selectedNotebookId changes for any
  // reason, including a successful auto-create send populating it with the
  // newly created notebook's id.
  const newNotebookMode = selectedNotebookId === ''
  const displayValue = newNotebookMode ? NEW_NOTEBOOK_VALUE : selectedNotebookId

  if (!hasAccounts) {
    return (
      <p class="caption">
        Connect a NotebookLM account with "Find accounts" above to send these sources. You can still
        back them up or export them.
      </p>
    )
  }

  return (
    <>
      <label class="field-label mb-1.5 block" for="notebook-select">
        {newNotebookMode ? 'Create New Notebook' : 'Choose Notebook'}
      </label>
      <div class="flex items-center gap-2">
        <select
          id="notebook-select"
          aria-label="NotebookLM notebook"
          class="select min-w-0 flex-1"
          value={displayValue}
          disabled={controlsDisabled}
          onChange={(e) => {
            const value = e.currentTarget.value
            onSelectNotebook(value === NEW_NOTEBOOK_VALUE ? '' : value)
          }}
        >
          <option value={NEW_NOTEBOOK_VALUE}>Create New Notebook</option>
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
      {stickyPreselected && !newNotebookMode && (
        <p class="caption mt-1">Remembered from last time — pick another to change it.</p>
      )}
      {newNotebookMode && (
        <input
          aria-label="New notebook title"
          type="text"
          class="input mt-2 w-full"
          // Pre-filled and editable, not a placeholder hint: an untouched
          // draft displays (and, per addDocs, sends as) the suggested title.
          // Typing edits from whatever's currently shown, so a first
          // keystroke naturally becomes "<suggestion><char>", not a blank
          // start — select-all is one gesture away if that's not wanted.
          value={newNotebookTitle || suggestedTitle}
          onInput={(e) => onNewNotebookTitleChange(e.currentTarget.value)}
        />
      )}
      <button
        type="button"
        class="btn btn-primary btn-lg mt-3 w-full"
        disabled={controlsDisabled || sendBusy || !hasDocs}
        onClick={onSend}
      >
        {sendBusy && <span class="spinner" />}
        {sendBusy ? 'Adding…' : 'Add to NotebookLM'}
      </button>
    </>
  )
}
