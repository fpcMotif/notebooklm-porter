import { useState } from 'preact/hooks'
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
  /** Placeholder for the new-notebook title field, and what a send with nothing selected creates. */
  suggestedTitle: string
  sendBusy: boolean
  onSend: () => void
}

/**
 * The popup's default, minimized surface: pick an existing notebook, or
 * leave it on "+ New notebook" and let sending auto-create one titled from
 * what's being added. Everything else (queue detail, source cleanup,
 * backup/export, settings, debug) lives in the Manage section instead.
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
  // Local, presentation-only: which affordance the dropdown shows. Choosing
  // "+ New notebook" clears the real selection (via onSelectNotebook('')) so
  // a send with nothing chosen takes the auto-create path; this flag only
  // decides whether the title field is visible.
  const [newNotebookMode, setNewNotebookMode] = useState(false)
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
        Notebook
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
            if (value === NEW_NOTEBOOK_VALUE) {
              setNewNotebookMode(true)
              onSelectNotebook('')
              // Pre-fill an editable starting point; don't clobber a draft the
              // user already typed if they're returning to this affordance.
              if (newNotebookTitle.trim() === '') onNewNotebookTitleChange(suggestedTitle)
              return
            }
            setNewNotebookMode(false)
            onSelectNotebook(value)
          }}
        >
          <option value={NEW_NOTEBOOK_VALUE}>+ New notebook</option>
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
          placeholder={suggestedTitle}
          value={newNotebookTitle}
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
        {sendBusy ? 'Sending…' : 'Send to NotebookLM'}
      </button>
    </>
  )
}
