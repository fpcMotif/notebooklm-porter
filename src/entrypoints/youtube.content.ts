/**
 * YouTube in-page NotebookLM Porter UI (issues #21 + #23 + #24):
 * - Tile three-dot item + thumbnail hover add (sticky auto-enqueue)
 * - Watch-page action-bar pill with Create New Notebook / Choose Notebook
 * - Playlist-header pill — same chip, same menu, whole-list capture
 *
 * Pure resolution/planning lives in `core/adapters/youtube/inpage*.ts`
 * (unit-tested). This file is DOM glue only — exercised by the real
 * extension, not jsdom.
 */
import { YOUTUBE_INPAGE_MATCHES } from '../core/adapters/youtube/adapter'
import {
  activeInPageAccount,
  planInPageAdd,
  preferredChooseNotebookId,
} from '../core/adapters/youtube/inpage-add'
import {
  resolveInPageCapture,
  resolvePlaylistPageCapture,
  resolveWatchPageCapture,
  TILE_TAGS,
  type InPageCapture,
} from '../core/adapters/youtube/inpage'
import { dbg } from '../core/debug'
import type { PorterMessage, PorterReply } from '../core/messaging'
import type { NotebookMeta } from '../core/notebooks/model'
import type { NotebookTarget } from '../core/accounts/ownership'
import { resolveStickyNotebookTarget } from '../core/routing/sticky'
import type { PorterSettings } from '../core/settings'

const MENU_SELECTORS = {
  menuTrigger: 'ytd-menu-renderer button, ytd-menu-renderer yt-icon-button',
  openListbox: 'tp-yt-paper-listbox#items',
  nativeItem: 'ytd-menu-service-item-renderer, ytd-menu-navigation-item-renderer',
} as const

/** Peer container for Like/Share/Save on the desktop watch page (feature-detect; fail soft). */
const WATCH_ACTIONS_SELECTORS = [
  '#actions #actions-inner #menu ytd-menu-renderer',
  '#actions ytd-menu-renderer',
  'ytd-watch-metadata #actions #menu',
  'ytd-watch-metadata #top-level-buttons-computed',
  '#top-level-buttons-computed',
  '#actions-inner #top-level-buttons-computed',
] as const

/**
 * Candidate containers for the playlist-header action area (feature-detect;
 * fail soft). YouTube renders the playlist header through two different
 * component families depending on rollout bucket:
 * - Modern: `yt-flexible-actions-view-model` inside `yt-page-header-view-model`
 * - Legacy: `#play-buttons` inside `ytd-playlist-sidebar-primary-info-renderer`
 */
const PLAYLIST_HEADER_SELECTORS = [
  'yt-flexible-actions-view-model',
  'ytd-playlist-sidebar-primary-info-renderer #play-buttons',
  'ytd-playlist-sidebar-primary-info-renderer #menu',
] as const

const PLAYLIST_TITLE_SELECTORS = [
  'yt-page-header-view-model h1',
  'yt-page-header-view-model [role="heading"]',
  'ytd-playlist-sidebar-primary-info-renderer h1',
  'ytd-playlist-sidebar-primary-info-renderer #title',
  'ytd-playlist-header-renderer h1',
  'ytd-playlist-header-renderer #title',
] as const

const TILE_QUERY = TILE_TAGS.join(',')

const TILE_LABEL = 'Add to NotebookLM'
const CHIP_LABEL = 'NotebookLM'
const CREATE_LABEL = 'Create New Notebook'
const CHOOSE_LABEL = 'Choose Notebook'
const FEEDBACK_RESET_MS = 1800
const HOVER_BUTTON_CLASS = 'porter-hover-add'
const HOVER_VISIBLE_CLASS = 'porter-hover-add-visible'
const STYLE_ELEMENT_ID = 'porter-inpage-style'
const HOVER_HIDE_DELAY_MS = 250
const WATCH_CHIP_HOST_ID = 'porter-watch-chip-host'
const PLAYLIST_CHIP_HOST_ID = 'porter-playlist-chip-host'

const NOTEBOOKLM_MARK_SVG = `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
  <path fill="currentColor" d="M6 4.5h7.2c2.4 0 4.3 1.9 4.3 4.3 0 1.5-.8 2.9-2 3.6 1.5.7 2.5 2.2 2.5 3.9 0 2.4-1.9 4.3-4.3 4.3H6V4.5zm2.4 2.2v3.8h4.4c.9 0 1.6-.7 1.6-1.6s-.7-1.6-1.6-1.6H8.4zm0 6v4.2h4.8c1 0 1.8-.8 1.8-1.8s-.8-1.8-1.8-1.8H8.4z"/>
</svg>`

const PLUS_SVG = `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
  <path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M12 5v14M5 12h14"/>
</svg>`

const BOOKMARK_SVG = `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
  <path fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" d="M7 4h10a1 1 0 0 1 1 1v15l-6-3.5L6 20V5a1 1 0 0 1 1-1z"/>
</svg>`

const enhancedTiles = new WeakSet<Element>()
const injectedListboxes = new WeakSet<Element>()

let pendingMenuCapture: InPageCapture | undefined
let chipBusy = false
let openMenuRoot: HTMLElement | undefined
let openMenuCleanup: (() => void) | undefined
let openMenuChip: HTMLButtonElement | undefined
let openMenuHostId: string | undefined

async function sendPorterMessage<K extends PorterMessage['type']>(
  msg: Extract<PorterMessage, { type: K }>,
): Promise<PorterReply<K>> {
  return browser.runtime.sendMessage(msg)
}

type CaptureOutcome =
  | { status: 'added' }
  | { status: 'captured-only' }
  | { status: 'failed'; reason: string }

async function captureDoc(
  capture: InPageCapture,
): Promise<{ ok: true; docId: string; title: string } | { ok: false; reason: string }> {
  const captureReply = await sendPorterMessage<'porter/capture-url'>({
    type: 'porter/capture-url',
    url: capture.url,
    tabId: 0,
  })
  if (!captureReply.ok) {
    dbg(
      'youtube-inpage',
      'capture failed',
      { url: capture.url, error: captureReply.error },
      { level: 'warn' },
    )
    return { ok: false, reason: captureReply.error }
  }
  const doc = captureReply.docs[0]
  if (doc === undefined) {
    dbg('youtube-inpage', 'capture returned no doc', { url: capture.url }, { level: 'warn' })
    return { ok: false, reason: 'Nothing captured' }
  }
  return { ok: true, docId: doc.id, title: doc.title }
}

async function enqueueDoc(docId: string, target: NotebookTarget): Promise<boolean> {
  const enqueueReply = await sendPorterMessage<'porter/queue-enqueue'>({
    type: 'porter/queue-enqueue',
    docIds: [docId],
    target,
  })
  if (!enqueueReply.ok) {
    dbg(
      'youtube-inpage',
      'enqueue failed',
      { docId, notebookId: target.notebookId, error: enqueueReply.error },
      { level: 'warn' },
    )
    return false
  }
  return true
}

/**
 * Capture, then best-effort auto-enqueue into YouTube's remembered notebook.
 * Capture failure is the only hard failure; missing sticky / failed enqueue
 * still counts as `captured-only`.
 */
async function captureAndAutoEnqueue(capture: InPageCapture): Promise<CaptureOutcome> {
  const captured = await captureDoc(capture)
  if (!captured.ok) return { status: 'failed', reason: captured.reason }

  const settingsReply = await sendPorterMessage<'porter/get-settings'>({
    type: 'porter/get-settings',
  })
  if (!settingsReply.ok) {
    dbg('youtube-inpage', 'captured; settings read failed, skipped auto-enqueue', {
      docId: captured.docId,
    })
    return { status: 'captured-only' }
  }

  const target = resolveStickyNotebookTarget(settingsReply.settings, 'youtube', capture.url)
  if (target === undefined) {
    dbg('youtube-inpage', 'captured; no sticky notebook yet', { docId: captured.docId })
    return { status: 'captured-only' }
  }

  const enqueued = await enqueueDoc(captured.docId, target)
  if (!enqueued) return { status: 'captured-only' }
  dbg('youtube-inpage', 'captured and auto-enqueued', {
    docId: captured.docId,
    notebookId: target.notebookId,
  })
  return { status: 'added' }
}

async function runCreateAndAdd(
  capture: InPageCapture,
  account: { authuser: number; accountEmail: string },
  title: string,
): Promise<CaptureOutcome> {
  const captured = await captureDoc(capture)
  if (!captured.ok) return { status: 'failed', reason: captured.reason }

  const createReply = await sendPorterMessage<'porter/create-notebook'>({
    type: 'porter/create-notebook',
    account,
    title: title || captured.title,
  })
  if (!createReply.ok) {
    dbg(
      'youtube-inpage',
      'create failed after capture',
      { docId: captured.docId, error: createReply.error },
      { level: 'warn' },
    )
    return { status: 'captured-only' }
  }

  const target: NotebookTarget = {
    ...account,
    notebookId: createReply.created.id,
  }
  const enqueued = await enqueueDoc(captured.docId, target)
  if (!enqueued) return { status: 'captured-only' }
  dbg('youtube-inpage', 'created notebook and enqueued', {
    docId: captured.docId,
    notebookId: target.notebookId,
  })
  return { status: 'added' }
}

async function runChooseAndAdd(
  capture: InPageCapture,
  target: NotebookTarget,
): Promise<CaptureOutcome> {
  const captured = await captureDoc(capture)
  if (!captured.ok) return { status: 'failed', reason: captured.reason }
  const enqueued = await enqueueDoc(captured.docId, target)
  if (!enqueued) return { status: 'captured-only' }
  dbg('youtube-inpage', 'chose notebook and enqueued', {
    docId: captured.docId,
    notebookId: target.notebookId,
  })
  return { status: 'added' }
}

// --- Shared styles (chip + tile) --------------------------------------

function ensureStylesInjected(): void {
  if (document.getElementById(STYLE_ELEMENT_ID) !== null) return
  const style = document.createElement('style')
  style.id = STYLE_ELEMENT_ID
  style.textContent = `
    .${HOVER_BUTTON_CLASS} {
      position: absolute;
      top: 6px;
      left: 6px;
      z-index: 3;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 32px;
      height: 32px;
      padding: 0;
      border: none;
      border-radius: 50%;
      background: var(--yt-spec-static-overlay-background-heavy, rgba(0, 0, 0, 0.6));
      color: var(--yt-spec-static-overlay-text-primary, #fff);
      cursor: pointer;
      opacity: 0;
      pointer-events: none;
      transition: opacity 120ms ease, background-color 120ms ease;
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
    }
    @media (prefers-reduced-motion: reduce) {
      .${HOVER_BUTTON_CLASS} { transition: none; }
      .porter-chip-btn, .porter-menu { transition: none !important; }
    }
    .${HOVER_BUTTON_CLASS}.${HOVER_VISIBLE_CLASS} {
      opacity: 1;
      pointer-events: auto;
    }
    .${HOVER_BUTTON_CLASS}:hover {
      background: var(--yt-spec-static-overlay-background-solid, rgba(0, 0, 0, 0.75));
    }
    .${HOVER_BUTTON_CLASS}:focus-visible {
      outline: 2px solid var(--yt-spec-static-brand-red, #f00);
      outline-offset: 2px;
    }
    .${HOVER_BUTTON_CLASS}:disabled {
      cursor: default;
      opacity: 0.7;
      pointer-events: none;
    }
    .${HOVER_BUTTON_CLASS}[data-porter-state='added'] {
      background: var(--yt-spec-badge-chip-background, #065fd4);
    }
    .${HOVER_BUTTON_CLASS}[data-porter-state='failed'] {
      background: var(--yt-spec-icon-inactive, #b3261e);
    }

    #${WATCH_CHIP_HOST_ID},
    #${PLAYLIST_CHIP_HOST_ID} {
      display: inline-flex;
      align-items: center;
      margin-left: 8px;
      position: relative;
      vertical-align: middle;
    }

    ytd-playlist-sidebar-primary-info-renderer #play-buttons > #${PLAYLIST_CHIP_HOST_ID} {
      display: inline-flex !important;
      flex: 0 0 auto;
      min-width: max-content;
      margin-left: 8px;
    }
    #${PLAYLIST_CHIP_HOST_ID} .porter-chip-btn {
      min-width: max-content;
    }
    .porter-chip-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 36px;
      padding: 0 16px;
      border: none;
      border-radius: 18px;
      background: var(--yt-spec-badge-chip-background, rgba(0, 0, 0, 0.05));
      color: var(--yt-spec-text-primary, #0f0f0f);
      font: 500 14px/36px "Roboto", "Arial", sans-serif;
      cursor: pointer;
      white-space: nowrap;
      transition: background-color 100ms ease;
    }
    html[dark] .porter-chip-btn,
    [dark] .porter-chip-btn {
      background: var(--yt-spec-badge-chip-background, rgba(255, 255, 255, 0.1));
      color: var(--yt-spec-text-primary, #f1f1f1);
    }
    .porter-chip-btn:hover {
      background: var(--yt-spec-button-chip-background-hover, rgba(0, 0, 0, 0.1));
    }
    html[dark] .porter-chip-btn:hover,
    [dark] .porter-chip-btn:hover {
      background: var(--yt-spec-button-chip-background-hover, rgba(255, 255, 255, 0.2));
    }
    .porter-chip-btn:focus-visible {
      outline: 2px solid var(--yt-spec-call-to-action, #065fd4);
      outline-offset: 2px;
    }
    .porter-chip-btn:disabled {
      opacity: 0.65;
      cursor: default;
    }
    .porter-chip-btn[data-porter-state='busy'] { opacity: 0.75; }
    .porter-chip-btn[data-porter-state='added'] {
      background: var(--yt-spec-call-to-action, #065fd4);
      color: #fff;
    }
    .porter-chip-btn[data-porter-state='failed'],
    .porter-chip-btn[data-porter-state='captured-only'] {
      background: var(--yt-spec-badge-chip-background, rgba(0, 0, 0, 0.08));
    }
    .porter-chip-btn .porter-chip-icon {
      display: inline-flex;
      width: 18px;
      height: 18px;
    }

    .porter-menu {
      position: absolute;
      top: calc(100% + 8px);
      left: 0;
      z-index: 3000;
      min-width: 240px;
      max-width: min(320px, 90vw);
      max-height: min(360px, 60vh);
      overflow: auto;
      padding: 8px 0;
      margin: 0;
      list-style: none;
      border-radius: 12px;
      background: var(--yt-spec-menu-background, var(--yt-spec-raised-background, #fff));
      color: var(--yt-spec-text-primary, #0f0f0f);
      box-shadow: 0 4px 32px rgba(0, 0, 0, 0.28);
      border: 1px solid var(--yt-spec-10-percent-layer, rgba(0, 0, 0, 0.1));
    }
    html[dark] .porter-menu,
    [dark] .porter-menu {
      background: var(--yt-spec-menu-background, #282828);
      color: var(--yt-spec-text-primary, #f1f1f1);
      border-color: var(--yt-spec-10-percent-layer, rgba(255, 255, 255, 0.1));
    }
    .porter-menu-item {
      display: flex;
      align-items: center;
      gap: 12px;
      width: 100%;
      padding: 0 16px;
      min-height: 40px;
      border: none;
      background: transparent;
      color: inherit;
      font: 400 14px/20px "Roboto", "Arial", sans-serif;
      text-align: left;
      cursor: pointer;
    }
    .porter-menu-item:hover,
    .porter-menu-item:focus-visible {
      background: var(--yt-spec-10-percent-layer, rgba(0, 0, 0, 0.05));
      outline: none;
    }
    .porter-menu-item:disabled {
      opacity: 0.5;
      cursor: default;
    }
    .porter-menu-item .porter-menu-icon {
      display: inline-flex;
      width: 20px;
      height: 20px;
      flex: 0 0 auto;
      color: var(--yt-spec-text-secondary, #606060);
    }
    html[dark] .porter-menu-item .porter-menu-icon,
    [dark] .porter-menu-item .porter-menu-icon {
      color: var(--yt-spec-text-secondary, #aaa);
    }
    .porter-menu-divider {
      height: 1px;
      margin: 8px 0;
      background: var(--yt-spec-10-percent-layer, rgba(0, 0, 0, 0.1));
      border: 0;
    }
    .porter-menu-caption {
      padding: 8px 16px;
      font: 400 13px/18px "Roboto", "Arial", sans-serif;
      color: var(--yt-spec-text-secondary, #606060);
    }
    .porter-menu-back {
      font-weight: 500;
    }
  `
  document.head.appendChild(style)
}

// --- Hover button -----------------------------------------------------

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
          ? 'Captured — open Porter to Choose Notebook'
          : TILE_LABEL
  button.setAttribute('aria-label', button.title)
}

function attachHoverButton(tile: Element): void {
  if (enhancedTiles.has(tile)) return
  enhancedTiles.add(tile)
  ensureTilePositioned(tile)

  const button = document.createElement('button')
  button.type = 'button'
  button.className = HOVER_BUTTON_CLASS
  button.innerHTML = NOTEBOOKLM_MARK_SVG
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

function buildMenuItem(template: Element, onActivate: () => void): HTMLElement {
  const nativeItem = template.querySelector('tp-yt-paper-item, [role="menuitem"]')
  const item = document.createElement('div')
  item.className = nativeItem?.className || template.className
  item.setAttribute('role', 'menuitem')
  item.tabIndex = 0

  const icon = document.createElement('div')
  icon.className = 'porter-menu-icon'
  icon.style.cssText =
    'display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;margin-right:12px;flex:0 0 auto;color:var(--yt-spec-text-primary, currentColor)'
  icon.innerHTML = NOTEBOOKLM_MARK_SVG
  item.appendChild(icon)

  const textWrapper = document.createElement('div')
  const nativeTextWrapper = template.querySelector('.text-wrapper')
  textWrapper.className = nativeTextWrapper?.className || 'text-wrapper'
  const title = document.createElement('span')
  const nativeTitle = template.querySelector('.title')
  title.className = nativeTitle?.className || 'title'
  title.textContent = TILE_LABEL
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
      captureAndAutoEnqueue(capture).catch((err: unknown) => {
        dbg('youtube-inpage', 'menu-item capture died', { error: String(err) }, { level: 'error' })
      })
    }),
  )
}

// --- Chip menu + header hosts ------------------------------------------

function textFromSelectors(selectors: readonly string[]): string | undefined {
  for (const selector of selectors) {
    const text = document.querySelector(selector)?.textContent?.trim()
    if (text) return text
  }
  return undefined
}

function youtubeDocumentTitle(): string {
  return document.title.replace(/ - YouTube$/i, '').trim()
}

function readWatchVideoTitle(): string {
  return (
    textFromSelectors([
      'h1.ytd-watch-metadata yt-formatted-string',
      'ytd-watch-metadata h1',
      '#title h1',
      'h1.title',
    ]) ?? youtubeDocumentTitle()
  )
}

function readPlaylistTitle(): string {
  const fallback = youtubeDocumentTitle()
  return textFromSelectors(PLAYLIST_TITLE_SELECTORS) ?? (fallback || 'YouTube playlist')
}

function queryFirstSelector(selectors: readonly string[]): Element | undefined {
  for (const selector of selectors) {
    const el = document.querySelector(selector)
    if (el !== null) return el
  }
  return undefined
}

function findWatchActionsContainer(): Element | undefined {
  return queryFirstSelector(WATCH_ACTIONS_SELECTORS)
}

function findPlaylistHeaderContainer(): Element | undefined {
  return queryFirstSelector(PLAYLIST_HEADER_SELECTORS)
}

function setChipState(
  button: HTMLButtonElement,
  state: 'idle' | 'busy' | 'open' | CaptureOutcome['status'] | 'guide',
  label?: string,
): void {
  const idleLabel = label ?? button.dataset.porterLabel ?? CHIP_LABEL
  button.disabled = state === 'busy'
  button.dataset.porterState = state
  const text = button.querySelector('.porter-chip-label')
  if (text) {
    text.textContent =
      state === 'busy'
        ? 'Adding…'
        : state === 'added'
          ? 'Added'
          : state === 'failed'
            ? 'Failed'
            : state === 'captured-only'
              ? 'Captured'
              : state === 'guide'
                ? 'Connect Porter'
                : idleLabel
  }
  button.setAttribute(
    'aria-label',
    state === 'guide' ? 'Open Porter to connect a NotebookLM account' : idleLabel,
  )
  button.setAttribute('aria-expanded', state === 'open' ? 'true' : 'false')
}

function closeChipMenu(hostId?: string): void {
  if (hostId !== undefined && openMenuHostId !== hostId) return

  if (openMenuCleanup !== undefined) {
    openMenuCleanup()
    openMenuCleanup = undefined
  }
  if (openMenuRoot !== undefined) {
    openMenuRoot.remove()
    openMenuRoot = undefined
  }
  if (openMenuChip !== undefined && openMenuChip.dataset.porterState === 'open') {
    setChipState(openMenuChip, 'idle')
  }
  openMenuChip = undefined
  openMenuHostId = undefined
}

function menuButton(
  label: string,
  iconHtml: string,
  onClick: () => void,
  options: { disabled?: boolean; className?: string } = {},
): HTMLButtonElement {
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = `porter-menu-item${options.className ? ` ${options.className}` : ''}`
  btn.setAttribute('role', 'menuitem')
  btn.disabled = options.disabled === true
  if (iconHtml !== '') {
    const icon = document.createElement('span')
    icon.className = 'porter-menu-icon'
    icon.innerHTML = iconHtml
    btn.append(icon)
  }
  const text = document.createElement('span')
  text.textContent = label
  btn.append(text)
  btn.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    onClick()
  })
  return btn
}

function renderRootMenu(
  menu: HTMLElement,
  chip: HTMLButtonElement,
  capture: InPageCapture,
  readTitle: () => string,
): void {
  menu.replaceChildren()
  menu.append(
    menuButton(CREATE_LABEL, PLUS_SVG, () => {
      void handleCreate(chip, capture, readTitle)
    }),
  )
  const divider = document.createElement('hr')
  divider.className = 'porter-menu-divider'
  menu.append(divider)
  menu.append(
    menuButton(CHOOSE_LABEL, BOOKMARK_SVG, () => {
      void handleChooseOpen(menu, chip, capture, readTitle)
    }),
  )
}

async function handleCreate(
  chip: HTMLButtonElement,
  capture: InPageCapture,
  readTitle: () => string,
): Promise<void> {
  if (chipBusy) return
  chipBusy = true
  closeChipMenu()
  setChipState(chip, 'busy')
  try {
    const settingsReply = await sendPorterMessage<'porter/get-settings'>({
      type: 'porter/get-settings',
    })
    const settings = settingsReply.ok ? settingsReply.settings : undefined
    const account = settings === undefined ? undefined : activeInPageAccount(settings)
    const plan = planInPageAdd('create', {
      url: capture.url,
      sourceTitle: readTitle(),
      account,
      notebooks: [],
    })
    if (plan.action === 'guide-connect') {
      setChipState(chip, 'guide')
      setTimeout(() => setChipState(chip, 'idle'), FEEDBACK_RESET_MS)
      return
    }
    if (plan.action !== 'create-and-add') {
      setChipState(chip, 'failed')
      setTimeout(() => setChipState(chip, 'idle'), FEEDBACK_RESET_MS)
      return
    }
    const outcome = await runCreateAndAdd(capture, plan.account, plan.title)
    setChipState(chip, outcome.status)
    setTimeout(() => setChipState(chip, 'idle'), FEEDBACK_RESET_MS)
  } catch (err) {
    dbg('youtube-inpage', 'create path died', { error: String(err) }, { level: 'error' })
    setChipState(chip, 'failed')
    setTimeout(() => setChipState(chip, 'idle'), FEEDBACK_RESET_MS)
  } finally {
    chipBusy = false
  }
}

async function handleChooseOpen(
  menu: HTMLElement,
  chip: HTMLButtonElement,
  capture: InPageCapture,
  readTitle: () => string,
): Promise<void> {
  menu.replaceChildren()
  const caption = document.createElement('div')
  caption.className = 'porter-menu-caption'
  caption.textContent = 'Loading notebooks…'
  menu.append(caption)

  const settingsReply = await sendPorterMessage<'porter/get-settings'>({
    type: 'porter/get-settings',
  })
  if (!settingsReply.ok) {
    caption.textContent = 'Could not load settings. Open Porter to continue.'
    return
  }
  const settings: PorterSettings = settingsReply.settings
  const account = activeInPageAccount(settings)
  if (account === undefined) {
    menu.replaceChildren()
    const guide = document.createElement('div')
    guide.className = 'porter-menu-caption'
    guide.textContent = 'Connect a NotebookLM account in Porter (Find accounts), then try again.'
    menu.append(guide)
    return
  }

  const listReply = await sendPorterMessage<'porter/list-notebooks'>({
    type: 'porter/list-notebooks',
    account,
  })
  if (!listReply.ok) {
    caption.textContent = listReply.error || 'Could not list notebooks. Open Porter to continue.'
    return
  }

  const notebooks: readonly NotebookMeta[] = listReply.notebooks
  const preferred = preferredChooseNotebookId(settings, notebooks, capture.url)
  menu.replaceChildren()
  menu.append(
    menuButton('← Back', '', () => renderRootMenu(menu, chip, capture, readTitle), {
      className: 'porter-menu-back',
    }),
  )
  const divider = document.createElement('hr')
  divider.className = 'porter-menu-divider'
  menu.append(divider)
  menu.append(
    menuButton('Refresh list', '', () => {
      void handleChooseOpen(menu, chip, capture, readTitle)
    }),
  )

  if (notebooks.length === 0) {
    const empty = document.createElement('div')
    empty.className = 'porter-menu-caption'
    empty.textContent = 'No notebooks yet — use Create New Notebook.'
    menu.append(empty)
    return
  }

  for (const notebook of notebooks) {
    const notebookTitle = notebook.title.trim() || notebook.id
    const label = preferred === notebook.id ? `${notebookTitle} (suggested)` : notebookTitle
    const item = menuButton(label, BOOKMARK_SVG, () => {
      void handleChoosePick(chip, capture, readTitle, account, notebook.id, notebooks)
    })
    item.dataset.porterNotebookId = notebook.id
    menu.append(item)
  }
}

async function handleChoosePick(
  chip: HTMLButtonElement,
  capture: InPageCapture,
  readTitle: () => string,
  account: { authuser: number; accountEmail: string },
  notebookId: string,
  notebooks: readonly NotebookMeta[],
): Promise<void> {
  if (chipBusy) return
  chipBusy = true
  closeChipMenu()
  setChipState(chip, 'busy')
  try {
    const plan = planInPageAdd('choose', {
      url: capture.url,
      sourceTitle: readTitle(),
      account,
      chosenNotebookId: notebookId,
      notebooks,
    })
    if (plan.action !== 'choose-and-add') {
      setChipState(chip, plan.action === 'guide-connect' ? 'guide' : 'failed')
      setTimeout(() => setChipState(chip, 'idle'), FEEDBACK_RESET_MS)
      return
    }
    const outcome = await runChooseAndAdd(capture, plan.target)
    setChipState(chip, outcome.status)
    setTimeout(() => setChipState(chip, 'idle'), FEEDBACK_RESET_MS)
  } catch (err) {
    dbg('youtube-inpage', 'choose path died', { error: String(err) }, { level: 'error' })
    setChipState(chip, 'failed')
    setTimeout(() => setChipState(chip, 'idle'), FEEDBACK_RESET_MS)
  } finally {
    chipBusy = false
  }
}

function openChipMenu(
  host: HTMLElement,
  chip: HTMLButtonElement,
  capture: InPageCapture,
  readTitle: () => string,
): void {
  closeChipMenu()
  const menu = document.createElement('div')
  menu.className = 'porter-menu'
  menu.setAttribute('role', 'menu')
  menu.tabIndex = -1
  renderRootMenu(menu, chip, capture, readTitle)
  host.appendChild(menu)
  openMenuRoot = menu
  openMenuChip = chip
  openMenuHostId = host.id
  setChipState(chip, 'open')

  const onDocPointer = (event: Event) => {
    const target = event.target
    if (!(target instanceof Node)) return
    if (host.contains(target)) return
    closeChipMenu()
  }
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      closeChipMenu()
      chip.focus()
    }
  }
  // Next tick so the opening click does not immediately close the menu.
  const timer = setTimeout(() => {
    document.addEventListener('click', onDocPointer, true)
    document.addEventListener('keydown', onKey, true)
  }, 0)
  openMenuCleanup = () => {
    clearTimeout(timer)
    document.removeEventListener('click', onDocPointer, true)
    document.removeEventListener('keydown', onKey, true)
  }
  menu.querySelector<HTMLElement>('.porter-menu-item')?.focus()
}

type ChipConfig = {
  hostId: string
  label: string
  captureDatasetKey: string
  findContainer: () => Element | undefined
  resolveCapture: () => InPageCapture | undefined
  readTitle: () => string
}

const WATCH_CHIP_CONFIG: ChipConfig = {
  hostId: WATCH_CHIP_HOST_ID,
  label: CHIP_LABEL,
  captureDatasetKey: 'porterVideoUrl',
  findContainer: findWatchActionsContainer,
  resolveCapture: () => resolveWatchPageCapture(location.href),
  readTitle: readWatchVideoTitle,
}

const PLAYLIST_CHIP_CONFIG: ChipConfig = {
  hostId: PLAYLIST_CHIP_HOST_ID,
  label: 'Add to NotebookLM',
  captureDatasetKey: 'porterPlaylistUrl',
  findContainer: findPlaylistHeaderContainer,
  resolveCapture: () => resolvePlaylistPageCapture(location.href),
  readTitle: readPlaylistTitle,
}

function ensureCaptureChip(config: ChipConfig): void {
  const capture = config.resolveCapture()
  const existing = document.getElementById(config.hostId)

  if (capture === undefined) {
    closeChipMenu(config.hostId)
    existing?.remove()
    return
  }

  const container = config.findContainer()
  if (container === undefined) {
    // Action area not ready / A/B layout — fail soft; tiles still work.
    return
  }

  if (existing !== null) {
    // Re-parent if YouTube rebuilt the actions row.
    if (existing.parentElement !== container) container.appendChild(existing)
    existing.dataset.porterLabel = config.label
    const chip = existing.querySelector<HTMLButtonElement>('.porter-chip-btn')
    if (chip !== null) {
      chip.dataset.porterLabel = config.label
      chip.dataset[config.captureDatasetKey] = capture.url
      if (chip.dataset.porterState === 'idle') setChipState(chip, 'idle', config.label)
    }
    return
  }
  const host = document.createElement('div')
  host.id = config.hostId
  host.dataset.porterLabel = config.label
  const chip = document.createElement('button')
  chip.type = 'button'
  chip.className = 'porter-chip-btn'
  chip.dataset[config.captureDatasetKey] = capture.url
  chip.dataset.porterLabel = config.label
  const icon = document.createElement('span')
  icon.className = 'porter-chip-icon'
  icon.innerHTML = NOTEBOOKLM_MARK_SVG
  const label = document.createElement('span')
  label.className = 'porter-chip-label'
  label.textContent = config.label
  chip.append(icon, label)
  setChipState(chip, 'idle', config.label)
  chip.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    if (chipBusy) return
    const current = config.resolveCapture()
    if (current === undefined) {
      closeChipMenu(config.hostId)
      return
    }
    chip.dataset[config.captureDatasetKey] = current.url
    if (openMenuRoot !== undefined) {
      if (openMenuHostId === config.hostId) {
        closeChipMenu()
        return
      }
      closeChipMenu()
    }
    openChipMenu(host, chip, current, config.readTitle)
  })
  host.appendChild(chip)
  container.appendChild(host)
}

function ensureWatchChip(): void {
  ensureCaptureChip(WATCH_CHIP_CONFIG)
}

function ensurePlaylistChip(): void {
  ensureCaptureChip(PLAYLIST_CHIP_CONFIG)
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
    ensureWatchChip()
    ensurePlaylistChip()
  })
}

export default defineContentScript({
  matches: [...YOUTUBE_INPAGE_MATCHES],
  runAt: 'document_idle',
  main() {
    document.documentElement.dataset.porterYoutubeInpage = 'loaded'
    dbg('youtube-inpage', 'content script loaded', { url: location.href })
    ensureStylesInjected()

    document.addEventListener('click', handleCapturePhaseClick, true)
    const observer = new MutationObserver(scheduleScan)
    observer.observe(document.body, { childList: true, subtree: true })
    document.addEventListener('yt-navigate-finish', () => {
      closeChipMenu()
      scheduleScan()
    })
    scheduleScan()
  },
})
