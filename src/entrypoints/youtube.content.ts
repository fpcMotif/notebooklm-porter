/**
 * YouTube in-page "Add to NotebookLM": an item appended to YouTube's own
 * three-dot actions menu, plus a hover button on each tile's thumbnail (spec:
 * docs issue #21). Both resolve the tile's capturable URL via
 * `core/adapters/youtube/inpage.ts` (pure, unit-tested), then drive the same
 * `porter/capture-url` message the popup and keyboard shortcut already use,
 * followed by `porter/get-settings` + `resolveStickyNotebookTarget` +
 * `porter/queue-enqueue` to auto-route into whichever notebook YouTube
 * captures were last sent to. No new message types, no new background code —
 * this file (and `inpage.ts`) is the entire feature.
 *
 * DOM glue only, exercised by the real extension per this repo's convention
 * (see `x.content.ts`) — not unit-tested. Every selector beyond the tile tags
 * already centralized in `inpage.ts` is listed in `MENU_SELECTORS` below, a
 * live capture of YouTube's current (undocumented, and expected to drift)
 * three-dot menu markup.
 */
import { YOUTUBE_INPAGE_MATCHES } from '../core/adapters/youtube/adapter'
import {
  resolveInPageCapture,
  TILE_TAGS,
  type InPageCapture,
} from '../core/adapters/youtube/inpage'
import { dbg } from '../core/debug'
import type { PorterMessage, PorterReply } from '../core/messaging'
import { resolveStickyNotebookTarget } from '../core/routing/sticky'

const MENU_SELECTORS = {
  // The three-dot trigger button inside a tile's own `ytd-menu-renderer`.
  menuTrigger: 'ytd-menu-renderer button, ytd-menu-renderer yt-icon-button',
  // The open flyout's item list — portaled to a page-level popup container,
  // detached from the tile that opened it.
  openListbox: 'tp-yt-paper-listbox#items',
  // One native item, used only as a class-borrowing template (see
  // `buildMenuItem`) — never cloned, to avoid re-triggering a Polymer
  // element's own connectedCallback/data-binding lifecycle.
  nativeItem: 'ytd-menu-service-item-renderer, ytd-menu-navigation-item-renderer',
} as const

// Reuses `inpage.ts`'s own tile-tag table — the single place that list is
// allowed to live — just for "where to attach a hover button".
const TILE_QUERY = TILE_TAGS.join(',')

const LABEL = 'Add to NotebookLM'
const FEEDBACK_RESET_MS = 1800
const HOVER_BUTTON_CLASS = 'porter-hover-add'
const HOVER_VISIBLE_CLASS = 'porter-hover-add-visible'
const STYLE_ELEMENT_ID = 'porter-inpage-style'
/** Survives YouTube's own hover-preview overlay transiently stealing the pointer mid-hover (see `ensureStylesInjected`). */
const HOVER_HIDE_DELAY_MS = 250

const enhancedTiles = new WeakSet<Element>()
const injectedListboxes = new WeakSet<Element>()

/** Set on a menu-trigger click, consumed by the next listbox that appears — see the module doc for why this is a best-effort, not a strict, pairing. */
let pendingMenuCapture: InPageCapture | undefined

async function sendPorterMessage<K extends PorterMessage['type']>(
  msg: Extract<PorterMessage, { type: K }>,
): Promise<PorterReply<K>> {
  return browser.runtime.sendMessage(msg)
}

type CaptureOutcome =
  | { status: 'added' }
  | { status: 'captured-only' }
  | { status: 'failed'; reason: string }

/**
 * Capture, then best-effort auto-enqueue into YouTube's remembered notebook.
 * A capture failure is the only real failure; a missing/failed sticky route
 * or a failed enqueue still counts as `captured-only` (matching the
 * context-menu-capture precedent: capture always lands locally first). Every
 * outcome is also logged through Porter's existing debug ring — the only
 * triage path available here, since there's no popup open to surface errors.
 */
async function captureAndAutoEnqueue(capture: InPageCapture): Promise<CaptureOutcome> {
  const captureReply = await sendPorterMessage<'porter/capture-url'>({
    type: 'porter/capture-url',
    url: capture.url,
    // `tabId` is required by the wire shape but inert here: YouTube's adapter
    // captures by URL fetch in the background, never by reading tab content.
    tabId: 0,
  })
  if (!captureReply.ok) {
    dbg(
      'youtube-inpage',
      'capture failed',
      { url: capture.url, error: captureReply.error },
      {
        level: 'warn',
      },
    )
    return { status: 'failed', reason: captureReply.error }
  }
  const doc = captureReply.docs[0]
  if (doc === undefined) {
    dbg('youtube-inpage', 'capture returned no doc', { url: capture.url }, { level: 'warn' })
    return { status: 'failed', reason: 'Nothing captured' }
  }

  const settingsReply = await sendPorterMessage<'porter/get-settings'>({
    type: 'porter/get-settings',
  })
  if (!settingsReply.ok) {
    dbg('youtube-inpage', 'captured; settings read failed, skipped auto-enqueue', {
      docId: doc.id,
    })
    return { status: 'captured-only' }
  }

  const target = resolveStickyNotebookTarget(settingsReply.settings, 'youtube', doc.canonicalUrl)
  if (target === undefined) {
    dbg('youtube-inpage', 'captured; no sticky notebook yet', { docId: doc.id })
    return { status: 'captured-only' }
  }

  const enqueueReply = await sendPorterMessage<'porter/queue-enqueue'>({
    type: 'porter/queue-enqueue',
    docIds: [doc.id],
    target,
  })
  if (!enqueueReply.ok) {
    dbg(
      'youtube-inpage',
      'captured; auto-enqueue failed',
      { docId: doc.id, notebookId: target.notebookId },
      { level: 'warn' },
    )
    return { status: 'captured-only' }
  }
  dbg('youtube-inpage', 'captured and auto-enqueued', {
    docId: doc.id,
    notebookId: target.notebookId,
  })
  return { status: 'added' }
}

// --- Hover button -----------------------------------------------------

/**
 * Injected once. Visibility is a plain class (`.${HOVER_VISIBLE_CLASS}`)
 * toggled from JS, not a CSS `:hover`/`:focus-within` selector — YouTube's
 * own hover-preview portals a new overlay over the thumbnail the instant the
 * pointer lands, which steals `:hover` off the tile before a CSS-only button
 * could ever be reached (see `attachHoverButton`'s grace-period handling).
 * `.porter-hover-tile`'s `position: relative` is scoped to a marker class
 * this script controls, never forced onto YouTube's own tile positioning
 * (that's still the conditional, safe-by-default `ensureTilePositioned`).
 */
function ensureStylesInjected(): void {
  if (document.getElementById(STYLE_ELEMENT_ID) !== null) return
  const style = document.createElement('style')
  style.id = STYLE_ELEMENT_ID
  style.textContent = `
    .${HOVER_BUTTON_CLASS} {
      position: absolute;
      top: 4px;
      left: 4px;
      z-index: 3;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 28px;
      height: 28px;
      padding: 0;
      border: none;
      border-radius: 50%;
      background: rgba(0, 0, 0, 0.75);
      color: #fff;
      cursor: pointer;
      opacity: 0;
      pointer-events: none;
      transition: opacity 120ms ease;
    }
    .${HOVER_BUTTON_CLASS}.${HOVER_VISIBLE_CLASS} {
      opacity: 1;
      pointer-events: auto;
    }
    .${HOVER_BUTTON_CLASS}:disabled {
      cursor: default;
      opacity: 0.7;
      pointer-events: none;
    }
    .${HOVER_BUTTON_CLASS}[data-porter-state='added'] { background: #0b57d0; }
    .${HOVER_BUTTON_CLASS}[data-porter-state='failed'] { background: #b3261e; }
  `
  document.head.appendChild(style)
}

/** Only sets `position: relative` when the tile isn't already positioned — never overrides YouTube's own layout. */
function ensureTilePositioned(tile: Element): void {
  if (!(tile instanceof HTMLElement)) return
  if (getComputedStyle(tile).position === 'static') tile.style.position = 'relative'
}

function setHoverButtonState(
  button: HTMLButtonElement,
  state: 'idle' | 'busy' | CaptureOutcome['status'],
): void {
  button.disabled = state === 'busy'
  button.dataset.porterState = state
  button.title =
    state === 'failed'
      ? 'NotebookLM Porter: capture failed'
      : state === 'added'
        ? 'Added to NotebookLM'
        : state === 'captured-only'
          ? 'Captured — open Porter to pick a notebook'
          : LABEL
  button.setAttribute('aria-label', button.title)
}

function attachHoverButton(tile: Element): void {
  if (enhancedTiles.has(tile)) return
  enhancedTiles.add(tile)
  ensureTilePositioned(tile)

  const button = document.createElement('button')
  button.type = 'button'
  button.className = HOVER_BUTTON_CLASS
  button.innerHTML =
    '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/></svg>'
  setHoverButtonState(button, 'idle')

  let hideTimer: ReturnType<typeof setTimeout> | undefined
  const show = () => {
    if (hideTimer !== undefined) clearTimeout(hideTimer)
    hideTimer = undefined
    button.classList.add(HOVER_VISIBLE_CLASS)
  }
  const scheduleHide = () => {
    if (hideTimer !== undefined) clearTimeout(hideTimer)
    hideTimer = setTimeout(() => button.classList.remove(HOVER_VISIBLE_CLASS), HOVER_HIDE_DELAY_MS)
  }
  if (tile instanceof HTMLElement) {
    tile.addEventListener('mouseenter', show)
    tile.addEventListener('mouseleave', scheduleHide)
  }
  button.addEventListener('mouseenter', show)
  button.addEventListener('mouseleave', scheduleHide)
  button.addEventListener('focus', show)
  button.addEventListener('blur', scheduleHide)

  button.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    const capture = resolveInPageCapture(tile)
    if (capture === undefined) return
    setHoverButtonState(button, 'busy')
    captureAndAutoEnqueue(capture)
      .then((outcome) => {
        setHoverButtonState(button, outcome.status)
        setTimeout(() => setHoverButtonState(button, 'idle'), FEEDBACK_RESET_MS)
        return undefined
      })
      .catch((err: unknown) => {
        dbg(
          'youtube-inpage',
          'hover-button capture died',
          { error: String(err) },
          { level: 'error' },
        )
        setHoverButtonState(button, 'failed')
        setTimeout(() => setHoverButtonState(button, 'idle'), FEEDBACK_RESET_MS)
        return undefined
      })
  })

  tile.appendChild(button)
}

// --- Three-dot menu item -----------------------------------------------

/**
 * Builds a menu item from plain elements carrying the same CSS classes a
 * native item uses (borrowed from `template`, never cloned) — YouTube's menu
 * styling is class-scoped ("shady DOM"), not real Shadow DOM, so plain
 * elements with matching classes render identically without instantiating
 * any of the native item's own custom-element/data-binding behavior.
 */
function buildMenuItem(template: Element, onActivate: () => void): HTMLElement {
  const nativeItem = template.querySelector('tp-yt-paper-item, [role="menuitem"]')
  const item = document.createElement('div')
  item.className = nativeItem?.className || template.className
  item.setAttribute('role', 'menuitem')
  item.tabIndex = 0

  const textWrapper = document.createElement('div')
  const nativeTextWrapper = template.querySelector('.text-wrapper')
  textWrapper.className = nativeTextWrapper?.className || 'text-wrapper'
  const title = document.createElement('span')
  const nativeTitle = template.querySelector('.title')
  title.className = nativeTitle?.className || 'title'
  title.textContent = LABEL
  textWrapper.appendChild(title)
  item.appendChild(textWrapper)

  const activate = () => {
    onActivate()
  }
  item.addEventListener('click', activate)
  item.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      activate()
    }
  })
  return item
}

function injectMenuItem(listbox: Element, capture: InPageCapture): void {
  if (injectedListboxes.has(listbox)) return
  const template = listbox.querySelector(MENU_SELECTORS.nativeItem)
  if (template === null) return
  injectedListboxes.add(listbox)
  listbox.appendChild(
    buildMenuItem(template, () => {
      // The native menu closes on any item click; there's nowhere left to
      // show inline feedback, so this is fire-and-forget. The toolbar badge
      // (background.ts, on any content-script-sourced capture) is the
      // confirmation for this path; the debug ring is the failure path.
      captureAndAutoEnqueue(capture).catch((err: unknown) => {
        dbg('youtube-inpage', 'menu-item capture died', { error: String(err) }, { level: 'error' })
      })
    }),
  )
}

// --- DOM observation ----------------------------------------------------

function handleCapturePhaseClick(event: MouseEvent): void {
  const target = event.target
  if (!(target instanceof Element)) return
  const trigger = target.closest(MENU_SELECTORS.menuTrigger)
  if (trigger === null) {
    pendingMenuCapture = undefined
    return
  }
  pendingMenuCapture = resolveInPageCapture(trigger)
}

function scanForTiles(root: ParentNode): void {
  for (const tile of root.querySelectorAll(TILE_QUERY)) {
    if (resolveInPageCapture(tile) !== undefined) attachHoverButton(tile)
  }
}

function scanForOpenMenus(root: ParentNode): void {
  if (pendingMenuCapture === undefined) return
  for (const listbox of root.querySelectorAll(MENU_SELECTORS.openListbox)) {
    if (injectedListboxes.has(listbox)) continue
    injectMenuItem(listbox, pendingMenuCapture)
    pendingMenuCapture = undefined
    return
  }
}

let scanScheduled = false

function scheduleScan(): void {
  if (scanScheduled) return
  scanScheduled = true
  requestAnimationFrame(() => {
    scanScheduled = false
    scanForTiles(document.body)
    scanForOpenMenus(document.body)
  })
}

export default defineContentScript({
  matches: [...YOUTUBE_INPAGE_MATCHES],
  runAt: 'document_idle',
  main() {
    // Unconditional startup signal — independent of whether any tile is ever
    // found — so "did the script load at all" is externally checkable
    // (`document.documentElement.dataset.porterYoutubeInpage`) without
    // depending on the (conditional, tile-dependent) style injection below.
    document.documentElement.dataset.porterYoutubeInpage = 'loaded'
    dbg('youtube-inpage', 'content script loaded', { url: location.href })
    ensureStylesInjected()

    document.addEventListener('click', handleCapturePhaseClick, true)
    const observer = new MutationObserver(scheduleScan)
    observer.observe(document.body, { childList: true, subtree: true })
    // YouTube's SPA navigation swaps page content without a reload; it also
    // trips the MutationObserver above, but an explicit rescan on the SPA's
    // own signal is cheap insurance against a missed batch.
    document.addEventListener('yt-navigate-finish', scheduleScan)
    scheduleScan()
  },
})
