import { GlobeIcon } from './icons'

interface CaptureButtonProps {
  capturable: string | undefined
  canEnrichTranscripts: boolean
  enrichTranscripts: boolean
  onEnrichChange: (value: boolean) => void
  busy: boolean
  error: string | undefined
  onCapture: () => void
}

export function CaptureButton({
  capturable,
  canEnrichTranscripts,
  enrichTranscripts,
  onEnrichChange,
  busy,
  error,
  onCapture,
}: CaptureButtonProps) {
  return (
    <>
      {capturable ? (
        <div>
          {canEnrichTranscripts && (
            <label class="caption mb-2 flex cursor-pointer items-start gap-2">
              <input
                type="checkbox"
                class="checkbox mt-0.5"
                checked={enrichTranscripts}
                disabled={busy}
                onChange={(event) => onEnrichChange(event.currentTarget.checked)}
              />
              <span>
                Capture available transcripts (up to 200 videos). Videos without a transcript use
                YouTube import.
              </span>
            </label>
          )}
          <button
            type="button"
            class="btn btn-outline btn-lg w-full"
            disabled={busy}
            onClick={onCapture}
          >
            {busy && <span class="spinner" />}
            {busy ? 'Capturing…' : capturable}
          </button>
        </div>
      ) : (
        <p class="caption flex items-center gap-2 py-0.5">
          <span class="site-chip site-chip--sm">
            <GlobeIcon size={12} />
          </span>
          Nothing capturable on this page.
        </p>
      )}
      {error && (
        <p class="status-text line-clamp-3" data-tone="error" role="status" title={error}>
          {error}
        </p>
      )}
    </>
  )
}
