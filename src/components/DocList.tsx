import type { NotebookLmAccountBinding, NotebookTarget } from '../core/accounts/ownership'
import type { NotebookMeta } from '../core/notebooks/model'
import type { SourceDoc } from '../core/model/types'
import { watchForTarget, watchTargetLabel } from '../core/popup/watches'
import { canWatchSource } from '../core/watch/eligibility'
import type { WatchView } from '../core/watch/watch'
import { CloseIcon, SiteIcon } from './icons'

interface DocListProps {
  docs: readonly SourceDoc[]
  watches: readonly WatchView[]
  notebooks: readonly NotebookMeta[]
  selectedNotebookTarget: NotebookTarget | undefined
  currentAccountBinding: NotebookLmAccountBinding | undefined
  accountBusy: boolean
  watchBusy: boolean
  unwatchBusy: boolean
  watchError: string | undefined
  onWatch: (docId: string) => void
  onUnwatch: (watchId: string) => void
  removeBusy: boolean
  removeError: string | undefined
  onRemove: (docId: string) => void
}

export function DocList({
  docs,
  watches,
  notebooks,
  selectedNotebookTarget,
  currentAccountBinding,
  accountBusy,
  watchBusy,
  unwatchBusy,
  watchError,
  onWatch,
  onUnwatch,
  removeBusy,
  removeError,
  onRemove,
}: DocListProps) {
  // Owns its own `zone` wrapper so this guard is the only thing deciding whether
  // the section shows: a caller-side `docs.length > 0` gate would unmount the
  // errors below, which outlive the queue that produced them.
  if (docs.length === 0 && watchError === undefined && removeError === undefined) return null

  return (
    <div class="zone">
      {docs.length > 0 && (
        <>
          <div class="eyebrow mb-2">
            Queue · <span class="num">{docs.length}</span>
          </div>
          {/* Capped so the queue can't push "Send to NotebookLM" past Chrome's 600px
              popup height once a handful of sources are staged. */}
          <ul class="card max-h-56 overflow-y-auto">
            {docs.map((doc) => {
              const docWatches = watches.filter((watch) => watch.sourceDocId === doc.id)
              const canWatch = canWatchSource(doc)
              const watchForSelectedNotebook = watchForTarget(
                docWatches,
                doc.id,
                selectedNotebookTarget,
              )
              return (
                <li key={doc.id} class="q-row">
                  <span class="site-chip site-chip--sm">
                    <SiteIcon site={doc.site} />
                  </span>
                  <div class="min-w-0 flex-1">
                    <span class="row-title block" title={doc.title}>
                      {doc.title}
                    </span>
                    <span class="caption block">
                      {doc.kind === 'playlist' ? (
                        'Playlist · overview + individual videos'
                      ) : (
                        <>
                          <span class="num">{doc.wordCount.toLocaleString()}</span> words
                        </>
                      )}
                    </span>
                    {docWatches.map((watch) => (
                      <div key={watch.id} class="caption mt-1">
                        {/* Stop stays on its own row: a long lastError used to push it
                            out of the card, where `overflow: hidden` made it unclickable. */}
                        <div class="flex items-baseline gap-2">
                          <span class="min-w-0 flex-1 truncate">
                            Auto-sync {watchTargetLabel(watch, currentAccountBinding, notebooks)} ·{' '}
                            {watch.status === 'active' ? (
                              <>
                                next{' '}
                                <span class="num">
                                  {new Date(watch.nextRunAt).toLocaleString()}
                                </span>
                              </>
                            ) : (
                              'disabled'
                            )}
                          </span>
                          <button
                            type="button"
                            class="btn-link btn-link-destructive shrink-0"
                            disabled={unwatchBusy}
                            onClick={() => onUnwatch(watch.id)}
                          >
                            Stop
                          </button>
                        </div>
                        {watch.lastError && (
                          <p class="line-clamp-2 text-destructive-text" title={watch.lastError}>
                            {watch.lastError}
                          </p>
                        )}
                      </div>
                    ))}
                    {canWatch &&
                      selectedNotebookTarget !== undefined &&
                      (watchForSelectedNotebook === undefined ||
                        watchForSelectedNotebook.status === 'disabled') && (
                        <button
                          type="button"
                          class="btn-link mt-1"
                          disabled={watchBusy || accountBusy}
                          onClick={() => onWatch(doc.id)}
                        >
                          {watchForSelectedNotebook?.status === 'disabled'
                            ? 'Resume watch every 6 hours'
                            : 'Watch every 6 hours'}
                        </button>
                      )}
                  </div>
                  <span class="q-row-actions">
                    <button
                      type="button"
                      class="btn-icon btn-icon-sm"
                      aria-label={`Remove ${doc.title} from the queue`}
                      disabled={removeBusy}
                      onClick={() => onRemove(doc.id)}
                    >
                      <CloseIcon size={12} />
                    </button>
                  </span>
                </li>
              )
            })}
          </ul>
        </>
      )}
      {watchError && (
        <p class="status-text line-clamp-3" data-tone="error" role="status" title={watchError}>
          {watchError}
        </p>
      )}
      {removeError && (
        <p class="status-text line-clamp-3" data-tone="error" role="status" title={removeError}>
          {removeError}
        </p>
      )}
    </div>
  )
}
