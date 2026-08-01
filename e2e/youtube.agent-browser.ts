import { spawn } from 'node:child_process'
import {
  connectPorterBackground,
  type CapturedSourceEvidence,
  type PorterBackgroundConnection,
  type PorterBackgroundDiagnostics,
  type QueueJobEvidence,
  type QueueJobFreshnessEvidence,
} from './porter-background'

type AgentBrowserResult = {
  success?: boolean
  data?: unknown
  error?: unknown
}

type YouTubeState = {
  href: string
  title: string
  marker: string | null
  style: boolean
  chip: boolean
  watchActions: boolean
  playlistHeader: boolean
  playlistChip: boolean
  playlistListId: string | null
  playlistCanonicalUrl: string | null
  playlistButtonUrl: string | null
  playlistButtonLabel: string | null
  playlistEntries: number
  tiles: number
  porterButtons: number
  body: string
}

type ConsoleMessage = {
  type?: string
  text?: string
}

type NotebookLmTabState = {
  href: string
  title: string
  body: string
}
type NotebookLmAccountTabState = NotebookLmTabState & {
  accountUi: boolean
}

type NotebookChooserRow = {
  title: string
  notebookId: string | null
}

type PlaylistInteractionState = {
  notebookTab: NotebookLmAccountTabState
  activeNotebookLmTab: {
    href: string
    title: string
    accountUi: boolean
  }
  rootMenuItems: readonly string[]
  chooserItems: readonly string[]
  chooserCaptions: readonly string[]
  notebookRows: readonly string[]
  closed: boolean
  destructive?: {
    selectedNotebookTitle: string
    notebookId: string
    finalState: 'added'
    source: CapturedSourceEvidence & { videoCount: number; videoIds: readonly string[] }
    queueJobs: readonly QueueJobEvidence[]
    queueEvidence: QueueJobFreshnessEvidence
    backgroundDiagnostics: PorterBackgroundDiagnostics
  }
}

type WatchInteractionState = {
  notebookTab: NotebookLmTabState
  rootMenuItems: readonly string[]
  chooserItems: readonly string[]
  chooserCaptions: readonly string[]
  closed: boolean
}

type DestructivePlaylistConfig = {
  url: string
  notebookTitle: string
  expectedItemCount: number
  expectedVideoIds: readonly string[]
}

type Scenario = {
  name: string
  url: string
  destructivePlaylist?: DestructivePlaylistConfig
}

type BrowserTab = {
  tabId: string
  url: string
}

const DEFAULT_CDP_PORT = '9222'
const DEFAULT_WATCH_URL = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
const DEFAULT_PLAYLIST_URL =
  'https://www.youtube.com/playlist?list=PLlaN88a7y2_plecYoJxvRFTLHVbIVAOoc'
const WAIT_MS = '10000'
const TILE_SELECTOR = [
  'ytd-rich-item-renderer',
  'ytd-video-renderer',
  'ytd-compact-video-renderer',
  'ytd-playlist-video-renderer',
  'ytd-playlist-renderer',
  'ytd-radio-renderer',
  'ytd-compact-playlist-renderer',
  'ytd-reel-item-renderer',
  'yt-lockup-view-model',
].join(',')
const WATCH_ACTION_SELECTORS = [
  '#actions #actions-inner #menu ytd-menu-renderer',
  '#actions ytd-menu-renderer',
  'ytd-watch-metadata #actions #menu',
  'ytd-watch-metadata #top-level-buttons-computed',
  '#top-level-buttons-computed',
  '#actions-inner #top-level-buttons-computed',
]
const PLAYLIST_HEADER_SELECTORS = [
  'yt-flexible-actions-view-model',
  'ytd-playlist-sidebar-primary-info-renderer #play-buttons',
  'ytd-playlist-sidebar-primary-info-renderer #menu',
]
const WATCH_CHIP_HOST_SELECTOR = '#porter-watch-chip-host'
const PLAYLIST_CHIP_HOST_SELECTOR = '#porter-playlist-chip-host'
const ROOT_MENU_LABELS = ['Create New Notebook', 'Choose Notebook'] as const
const CHOOSER_NON_NOTEBOOK_LABELS = new Set<string>([
  ...ROOT_MENU_LABELS,
  '← Back',
  'Refresh list',
  '',
])
const CHOOSER_REJECTION_PATTERN = /^(loading notebooks|could not|connect|no notebooks|error)/i

function environmentValue(name: string): string | undefined {
  const value = process.env[name]?.trim()
  return value === undefined || value === '' ? undefined : value
}

function parsePositiveSafeIntegerEnvironment(name: string, value: string): number {
  if (!/^\d+$/.test(value)) {
    throw new Error(`${name} must be a positive safe integer, got ${JSON.stringify(value)}.`)
  }
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive safe integer, got ${JSON.stringify(value)}.`)
  }
  return parsed
}

function parseExpectedVideoIds(name: string, value: string): readonly string[] {
  const videoIds = value
    .split(',')
    .map((videoId) => videoId.trim())
    .filter((videoId) => videoId !== '')
  if (
    videoIds.length === 0 ||
    videoIds.some((videoId) => !/^[A-Za-z0-9_-]{11}$/.test(videoId)) ||
    new Set(videoIds).size !== videoIds.length
  ) {
    throw new Error(`${name} must be a comma-separated, duplicate-free list of YouTube video ids.`)
  }
  return videoIds
}

const destructivePlaylistUrl = environmentValue('YOUTUBE_E2E_DESTRUCTIVE_PLAYLIST_URL')
const destructiveNotebookTitle = environmentValue('YOUTUBE_E2E_TEST_NOTEBOOK_TITLE')
const destructivePlaylistItemCount = environmentValue('YOUTUBE_E2E_DESTRUCTIVE_PLAYLIST_ITEM_COUNT')
const destructivePlaylistVideoIds = environmentValue('YOUTUBE_E2E_DESTRUCTIVE_PLAYLIST_VIDEO_IDS')
let destructivePlaylist: DestructivePlaylistConfig | undefined
if (
  destructivePlaylistUrl !== undefined ||
  destructiveNotebookTitle !== undefined ||
  destructivePlaylistItemCount !== undefined ||
  destructivePlaylistVideoIds !== undefined
) {
  if (
    destructivePlaylistUrl === undefined ||
    destructiveNotebookTitle === undefined ||
    destructivePlaylistItemCount === undefined ||
    destructivePlaylistVideoIds === undefined
  ) {
    throw new Error(
      'Set YOUTUBE_E2E_DESTRUCTIVE_PLAYLIST_URL, YOUTUBE_E2E_TEST_NOTEBOOK_TITLE, YOUTUBE_E2E_DESTRUCTIVE_PLAYLIST_ITEM_COUNT, and YOUTUBE_E2E_DESTRUCTIVE_PLAYLIST_VIDEO_IDS for destructive playlist coverage.',
    )
  }
  const expectedItemCount = parsePositiveSafeIntegerEnvironment(
    'YOUTUBE_E2E_DESTRUCTIVE_PLAYLIST_ITEM_COUNT',
    destructivePlaylistItemCount,
  )
  const expectedVideoIds = parseExpectedVideoIds(
    'YOUTUBE_E2E_DESTRUCTIVE_PLAYLIST_VIDEO_IDS',
    destructivePlaylistVideoIds,
  )
  if (expectedVideoIds.length !== expectedItemCount) {
    throw new Error(
      'YOUTUBE_E2E_DESTRUCTIVE_PLAYLIST_ITEM_COUNT must equal the number of YOUTUBE_E2E_DESTRUCTIVE_PLAYLIST_VIDEO_IDS.',
    )
  }
  destructivePlaylist = {
    url: canonicalPlaylistUrlFromInput(destructivePlaylistUrl),
    notebookTitle: destructiveNotebookTitle,
    expectedItemCount,
    expectedVideoIds,
  }
}

const cdpTarget =
  process.env.E2E_CDP_URL?.trim() || process.env.E2E_CDP_PORT?.trim() || DEFAULT_CDP_PORT
const cdpArgs = ['--cdp', cdpTarget]
const reloadInstalledExtension = environmentValue('E2E_RELOAD_EXTENSION') === '1'
let porterBackgroundConnection: PorterBackgroundConnection | undefined
async function getPorterBackground(): Promise<PorterBackgroundConnection> {
  if (porterBackgroundConnection === undefined) {
    porterBackgroundConnection = await connectPorterBackground(cdpTarget)
  }
  return porterBackgroundConnection
}
const scenarios: readonly Scenario[] = [
  { name: 'youtube-home', url: 'https://www.youtube.com/' },
  { name: 'youtube-watch', url: process.env.YOUTUBE_WATCH_URL?.trim() || DEFAULT_WATCH_URL },
  {
    name: 'youtube-playlist',
    url: process.env.YOUTUBE_PLAYLIST_URL?.trim() || DEFAULT_PLAYLIST_URL,
  },
  ...(destructivePlaylist === undefined
    ? []
    : [
        {
          name: 'youtube-playlist-destructive',
          url: destructivePlaylist.url,
          destructivePlaylist,
        },
      ]),
]

function commandLabel(args: readonly string[]): string {
  return ['bunx', 'agent-browser', ...args].join(' ')
}

async function runAgentBrowser(...args: readonly string[]): Promise<unknown> {
  const fullArgs = ['agent-browser', ...cdpArgs, '--json', ...args]
  const child = spawn('bunx', fullArgs, { stdio: ['ignore', 'pipe', 'pipe'] })
  const stdout: string[] = []
  const stderr: string[] = []
  child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk.toString()))
  child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk.toString()))

  const exitCode = await new Promise<number>((resolve) => {
    child.once('close', (code) => resolve(code ?? 1))
    child.once('error', () => resolve(1))
  })
  const output = stdout.join('').trim()
  const errorOutput = stderr.join('').trim()
  if (exitCode !== 0) {
    throw new Error(
      `${commandLabel(args)} failed with exit ${exitCode}. ${errorOutput || output || 'No output.'}`,
    )
  }
  try {
    const result = JSON.parse(output) as AgentBrowserResult
    if (result.success === false) {
      throw new Error(String(result.error ?? 'agent-browser returned success=false'))
    }
    return result.data ?? result
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error(`${commandLabel(args)} returned invalid JSON: ${output || errorOutput}`, {
        cause: error,
      })
    }
    throw new Error(`${commandLabel(args)} failed: ${String(error)}`, { cause: error })
  }
}
function batchEval(expression: string): string {
  const encoded = Buffer.from(expression, 'utf8').toString('base64')
  return `eval ${JSON.stringify(`(0,eval)(new TextDecoder().decode(Uint8Array.from(atob(${JSON.stringify(encoded)}), (char) => char.charCodeAt(0))))`)}`
}

function lastBatchResult(value: unknown): unknown {
  if (!Array.isArray(value)) return value
  const last = value.at(-1)
  if (typeof last !== 'object' || last === null) return last
  const result = last as {
    data?: unknown
    error?: unknown
    result?: unknown
    success?: boolean
  }
  if (result.success === false) {
    throw new Error(String(result.error ?? 'agent-browser batch command failed'))
  }
  return result.result ?? result.data ?? result
}

async function runAgentBrowserBatch(...commands: readonly string[]): Promise<unknown> {
  return lastBatchResult(await runAgentBrowser('batch', ...commands))
}

function parseEvalValue(value: unknown): unknown {
  const result =
    typeof value === 'object' && value !== null && 'result' in value
      ? (value as { result?: unknown }).result
      : value
  if (typeof result !== 'string') return result
  try {
    return JSON.parse(result)
  } catch {
    return result
  }
}

function parseEvalState(value: unknown): YouTubeState {
  const parsed = parseEvalValue(value) as YouTubeState
  const text = JSON.stringify(parsed)
  if (
    typeof parsed.href !== 'string' ||
    typeof parsed.title !== 'string' ||
    (parsed.marker !== null && typeof parsed.marker !== 'string') ||
    typeof parsed.style !== 'boolean' ||
    typeof parsed.chip !== 'boolean' ||
    typeof parsed.watchActions !== 'boolean' ||
    typeof parsed.playlistHeader !== 'boolean' ||
    typeof parsed.playlistChip !== 'boolean' ||
    (parsed.playlistListId !== null && typeof parsed.playlistListId !== 'string') ||
    (parsed.playlistCanonicalUrl !== null && typeof parsed.playlistCanonicalUrl !== 'string') ||
    (parsed.playlistButtonUrl !== null && typeof parsed.playlistButtonUrl !== 'string') ||
    (parsed.playlistButtonLabel !== null && typeof parsed.playlistButtonLabel !== 'string') ||
    typeof parsed.playlistEntries !== 'number' ||
    typeof parsed.tiles !== 'number' ||
    typeof parsed.porterButtons !== 'number' ||
    typeof parsed.body !== 'string'
  ) {
    throw new Error(`Unexpected page state: ${text}`)
  }
  return parsed
}

function parseBrowserTabs(value: unknown): readonly BrowserTab[] {
  if (typeof value !== 'object' || value === null || !('tabs' in value)) return []
  const tabsValue = (value as { tabs?: unknown }).tabs
  if (!Array.isArray(tabsValue)) return []
  return tabsValue.filter((tab): tab is BrowserTab => {
    if (typeof tab !== 'object' || tab === null) return false
    const candidate = tab as Partial<BrowserTab>
    return typeof candidate.tabId === 'string' && typeof candidate.url === 'string'
  })
}

async function findExistingTab(
  predicate: (tab: BrowserTab) => boolean,
  errorMessage: string,
): Promise<BrowserTab> {
  const tab = parseBrowserTabs(await runAgentBrowser('tab', 'list')).find(predicate)
  if (tab === undefined) throw new Error(errorMessage)
  return tab
}

function parseBrowserTab(value: unknown, fallbackUrl: string): BrowserTab | undefined {
  const queue: unknown[] = [parseEvalValue(value)]
  const seen = new Set<unknown>()
  while (queue.length > 0) {
    const current = queue.shift()
    if (typeof current !== 'object' || current === null || seen.has(current)) continue
    seen.add(current)
    if (Array.isArray(current)) {
      queue.push(...current)
      continue
    }
    const candidate = current as Record<string, unknown>
    const tabId =
      typeof candidate.tabId === 'string'
        ? candidate.tabId
        : typeof candidate.id === 'string'
          ? candidate.id
          : undefined
    if (tabId !== undefined && tabId.trim() !== '') {
      return {
        tabId,
        url:
          typeof candidate.url === 'string'
            ? candidate.url
            : typeof candidate.href === 'string'
              ? candidate.href
              : fallbackUrl,
      }
    }
    for (const key of ['tab', 'tabs', 'target', 'page', 'data', 'result']) {
      if (key in candidate) queue.push(candidate[key])
    }
  }
  return undefined
}

async function openIsolatedYouTubeTab(url: string): Promise<BrowserTab> {
  const tab = parseBrowserTab(await runAgentBrowser('tab', 'new', url), url)
  if (tab === undefined) {
    throw new Error(`Could not create an isolated YouTube tab for ${url}`)
  }
  return tab
}

async function closeIsolatedYouTubeTab(tab: BrowserTab): Promise<void> {
  await runAgentBrowser('tab', 'close', tab.tabId)
}

async function inspectExistingNotebookLmTab(): Promise<NotebookLmTabState> {
  const tab = await findExistingTab(
    (candidate) => candidate.url.startsWith('https://notebook.google.com/'),
    'No existing NotebookLM tab found in Chrome; open NotebookLM and rerun the E2E command.',
  )
  const state = parseEvalValue(
    await runAgentBrowserBatch(
      `tab ${tab.tabId}`,
      batchEval(`JSON.stringify({
        href: location.href,
        title: document.title,
        body: document.body?.innerText?.slice(0, 800) ?? '',
      })`),
    ),
  ) as NotebookLmTabState
  if (
    typeof state.href !== 'string' ||
    typeof state.title !== 'string' ||
    typeof state.body !== 'string' ||
    !state.href.startsWith('https://notebook.google.com/') ||
    !/notebook|create new/i.test(state.body)
  ) {
    throw new Error(`Existing NotebookLM tab did not show NotebookLM UI: ${JSON.stringify(state)}`)
  }
  return state
}
async function inspectExistingNotebookLmAccountTab(): Promise<NotebookLmAccountTabState> {
  const tab = await findExistingTab(
    (candidate) => candidate.url.startsWith('https://notebook.google.com/'),
    'No existing NotebookLM tab found in Chrome; open NotebookLM and rerun the E2E command.',
  )
  const state = parseEvalValue(
    await runAgentBrowserBatch(
      `tab ${tab.tabId}`,
      batchEval(`JSON.stringify({
        href: location.href,
        title: document.title,
        body: document.body?.innerText?.slice(0, 800) ?? '',
        accountUi:
          document.querySelector('a[href*="SignOutOptions"]') !== null ||
          [...document.querySelectorAll('a, button, [role="button"]')].some((el) =>
            /google account|account|profile/i.test(el.getAttribute('aria-label') ?? ''),
          ),
      })`),
    ),
  ) as NotebookLmAccountTabState
  if (
    typeof state.href !== 'string' ||
    typeof state.title !== 'string' ||
    typeof state.body !== 'string' ||
    typeof state.accountUi !== 'boolean' ||
    !state.href.startsWith('https://notebook.google.com/') ||
    !/notebook|create new/i.test(state.body)
  ) {
    throw new Error(`Existing NotebookLM tab did not show NotebookLM UI: ${JSON.stringify(state)}`)
  }
  if (!state.accountUi) {
    throw new Error(`NotebookLM account UI is unavailable: ${JSON.stringify(state)}`)
  }
  return state
}

type MenuState = {
  expanded: string | null
  menu: boolean
  menuVisible: boolean
  items: readonly string[]
  selectableItems: readonly string[]
  selectableRows: readonly NotebookChooserRow[]
  captions: readonly string[]
}

async function readMenuState(
  tabId: string,
  hostSelector = WATCH_CHIP_HOST_SELECTOR,
): Promise<MenuState> {
  return parseEvalValue(
    await runAgentBrowserBatch(
      `tab ${tabId}`,
      batchEval(`(() => {
        const host = document.querySelector(${JSON.stringify(hostSelector)})
        const button = host?.querySelector('.porter-chip-btn')
        const menu = host?.querySelector('.porter-menu')
        const menuVisible = menu instanceof HTMLElement
          ? (() => {
              const style = getComputedStyle(menu)
              return style.display !== 'none' && style.visibility !== 'hidden'
            })()
          : false
        const itemText = (el) => el.textContent?.trim() ?? ''
        const itemNodes = [...(host?.querySelectorAll('.porter-menu-item') ?? [])]
        const selectableNodes = itemNodes.filter((el) => !(el instanceof HTMLButtonElement) || !el.disabled)
        const captionNodes = [...(host?.querySelectorAll('.porter-menu-caption') ?? [])]
        return JSON.stringify({
          expanded: button?.getAttribute('aria-expanded') ?? null,
          menu: menu !== null,
          menuVisible,
          items: itemNodes.map(itemText),
          selectableItems: selectableNodes.map(itemText),
          selectableRows: selectableNodes.map((el) => ({
            title: itemText(el),
            notebookId: el instanceof HTMLElement ? el.getAttribute('data-porter-notebook-id') : null,
          })),
          captions: captionNodes.map(itemText),
        })
      })()`),
    ),
  ) as MenuState
}

async function runWatchInteraction(youtubeTab: BrowserTab): Promise<WatchInteractionState> {
  const notebookTab = await inspectExistingNotebookLmTab()
  await runAgentBrowserBatch(
    `tab ${youtubeTab.tabId}`,
    batchEval(
      "document.querySelector('#porter-watch-chip-host .porter-chip-btn')?.click(); 'opened'",
    ),
    'wait 500',
  )
  const root = await readMenuState(youtubeTab.tabId)
  if (
    root.expanded !== 'true' ||
    !root.menu ||
    !root.items.includes('Create New Notebook') ||
    !root.items.includes('Choose Notebook')
  ) {
    throw new Error(`Porter watch menu did not open correctly: ${JSON.stringify(root)}`)
  }

  await runAgentBrowserBatch(
    `tab ${youtubeTab.tabId}`,
    batchEval(`(() => {
      const item = [...document.querySelectorAll('#porter-watch-chip-host .porter-menu-item')].find((el) => el.textContent?.trim() === 'Choose Notebook');
      item?.click();
      return 'choose-clicked';
    })()`),
    'wait 5000',
  )
  const chooser = await readMenuState(youtubeTab.tabId)
  const notebookItems = chooser.items.filter(
    (item) => item !== '← Back' && item !== 'Refresh list' && item !== '',
  )
  const errorText = [...chooser.items, ...chooser.captions].find((text) =>
    /^(could not|connect|no notebooks|error)/i.test(text),
  )
  if (errorText !== undefined || notebookItems.length === 0) {
    throw new Error(
      `NotebookLM chooser did not return real notebooks: ${JSON.stringify({
        chooser,
        notebookTab,
      })}`,
    )
  }

  await runAgentBrowserBatch(
    `tab ${youtubeTab.tabId}`,
    batchEval(
      "document.querySelector('#porter-watch-chip-host .porter-chip-btn')?.click(); 'closed'",
    ),
    'wait 500',
  )
  const closed = await readMenuState(youtubeTab.tabId)
  if (closed.expanded !== 'false' || closed.menu) {
    throw new Error(`Porter watch menu did not close correctly: ${JSON.stringify(closed)}`)
  }
  return {
    notebookTab,
    rootMenuItems: root.items,
    chooserItems: chooser.items,
    chooserCaptions: chooser.captions,
    closed: true,
  }
}

function rootLabelsAreExact(items: readonly string[]): boolean {
  return (
    items.length === ROOT_MENU_LABELS.length &&
    items.every((item, index) => item === ROOT_MENU_LABELS[index])
  )
}

function canonicalPlaylistUrlFromInput(input: string): string {
  const url = new URL(input)
  const listId = url.searchParams.get('list')
  if (!/(^|\.)youtube\.com$/i.test(url.hostname) || url.pathname !== '/playlist' || !listId) {
    throw new Error(`Destructive playlist URL must be a YouTube playlist URL: ${input}`)
  }
  return `https://www.youtube.com/playlist?list=${listId}`
}

function selectableNotebookRows(menu: MenuState): readonly NotebookChooserRow[] {
  return menu.selectableRows.filter((row) => !CHOOSER_NON_NOTEBOOK_LABELS.has(row.title))
}

function chooserRejection(menu: MenuState): string | undefined {
  return [...menu.captions, ...menu.items].find((text) => CHOOSER_REJECTION_PATTERN.test(text))
}

async function waitForNotebookRows(
  tabId: string,
  hostSelector: string,
): Promise<{ chooser: MenuState; notebookRows: readonly NotebookChooserRow[] }> {
  let chooser = await readMenuState(tabId, hostSelector)
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const notebookRows = selectableNotebookRows(chooser)
    if (notebookRows.length > 0) return { chooser, notebookRows }

    const rejection = chooserRejection(chooser)
    if (rejection !== undefined && !/^loading notebooks/i.test(rejection)) {
      throw new Error(
        `NotebookLM chooser is not selectable (${rejection}): ${JSON.stringify({ chooser })}`,
      )
    }

    await runAgentBrowserBatch(`tab ${tabId}`, 'wait 500')
    chooser = await readMenuState(tabId, hostSelector)
  }

  const rejection = chooserRejection(chooser)
  throw new Error(
    `NotebookLM chooser did not expose selectable notebook rows: ${JSON.stringify({
      chooser,
      rejection: rejection ?? 'no selectable notebook rows',
    })}`,
  )
}

type ImportFeedbackState = 'added' | 'captured-only' | 'failed'

async function waitForImportFeedback(
  tabId: string,
  selector: string,
): Promise<ImportFeedbackState> {
  let sawBusy = false
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const state = parseEvalValue(
      await runAgentBrowserBatch(
        `tab ${tabId}`,
        batchEval(
          `document.querySelector(${JSON.stringify(selector)})?.getAttribute('data-porter-state') ?? null`,
        ),
      ),
    )
    if (state === 'busy') sawBusy = true
    if (state === 'added' || state === 'captured-only' || state === 'failed') {
      if (!sawBusy) {
        throw new Error(`Import did not expose a busy state before ${state}`)
      }
      return state
    }
    await runAgentBrowserBatch(`tab ${tabId}`, 'wait 500')
  }
  throw new Error(`Import did not reach a terminal state: ${selector}`)
}

async function clickExplicitNotebook(
  tabId: string,
  notebookTitle: string,
): Promise<{ selectedNotebookTitle: string; notebookId: string }> {
  const result = parseEvalValue(
    await runAgentBrowserBatch(
      `tab ${tabId}`,
      batchEval(`(() => {
        const exactLabels = [${JSON.stringify(notebookTitle)}, ${JSON.stringify(`${notebookTitle} (suggested)`)}]
        const rows = [...document.querySelectorAll('#porter-playlist-chip-host .porter-menu-item')]
          .filter((item) => !(item instanceof HTMLButtonElement) || !item.disabled)
          .map((item) => ({
            element: item,
            title: item.textContent?.trim() ?? '',
            notebookId: item instanceof HTMLElement ? item.getAttribute('data-porter-notebook-id') : null,
          }))
        const matches = rows.filter((row) => exactLabels.includes(row.title))
        const evidence = matches.map((row) => ({
          title: row.title,
          notebookId: row.notebookId,
        }))
        if (matches.length !== 1) {
          return JSON.stringify({ matches: evidence })
        }
        const match = matches[0]
        if (match === undefined || !(match.element instanceof HTMLElement)) {
          return JSON.stringify({ matches: evidence })
        }
        if (match.notebookId === null || match.notebookId.trim() === '') {
          return JSON.stringify({ missingNotebookId: { title: match.title, notebookId: match.notebookId } })
        }
        match.element.click()
        return JSON.stringify({
          selectedNotebookTitle: match.title,
          notebookId: match.notebookId,
        })
      })()`),
    ),
  ) as {
    selectedNotebookTitle?: unknown
    notebookId?: unknown
    matches?: unknown
    missingNotebookId?: unknown
  }
  if (typeof result.selectedNotebookTitle !== 'string' || typeof result.notebookId !== 'string') {
    throw new Error(
      `Expected exactly one explicit test notebook titled ${JSON.stringify(
        notebookTitle,
      )} with data-porter-notebook-id: ${JSON.stringify(result)}`,
    )
  }
  return {
    selectedNotebookTitle: result.selectedNotebookTitle,
    notebookId: result.notebookId,
  }
}

async function runPlaylistInteraction(
  youtubeTab: BrowserTab,
  destructiveConfig?: DestructivePlaylistConfig,
): Promise<PlaylistInteractionState> {
  const notebookTab = await inspectExistingNotebookLmAccountTab()
  await runAgentBrowserBatch(
    `tab ${youtubeTab.tabId}`,
    batchEval(
      "document.querySelector('#porter-playlist-chip-host .porter-chip-btn')?.click(); 'opened'",
    ),
    'wait 500',
  )
  const root = await readMenuState(youtubeTab.tabId, PLAYLIST_CHIP_HOST_SELECTOR)
  if (
    root.expanded !== 'true' ||
    !root.menu ||
    !root.menuVisible ||
    !rootLabelsAreExact(root.items)
  ) {
    throw new Error(`Porter playlist menu did not open correctly: ${JSON.stringify(root)}`)
  }

  const chooseClick = parseEvalValue(
    await runAgentBrowserBatch(
      `tab ${youtubeTab.tabId}`,
      batchEval(`(() => {
        const item = [...document.querySelectorAll('#porter-playlist-chip-host .porter-menu-item')]
          .find((el) => el.textContent?.trim() === 'Choose Notebook')
        if (!(item instanceof HTMLElement)) return 'choose-missing'
        item.click()
        return 'choose-clicked'
      })()`),
    ),
  )
  if (chooseClick !== 'choose-clicked') {
    throw new Error(
      `Porter playlist Choose Notebook item was not clickable: ${String(chooseClick)}`,
    )
  }

  const { chooser, notebookRows } = await waitForNotebookRows(
    youtubeTab.tabId,
    PLAYLIST_CHIP_HOST_SELECTOR,
  )

  let destructive: PlaylistInteractionState['destructive']
  if (destructiveConfig !== undefined) {
    const porterBackground = await getPorterBackground()
    const sourceDocsBefore = await porterBackground.snapshotSourceDocs()
    const queueJobsBefore = await porterBackground.snapshotQueueJobs()
    const selectedNotebook = await clickExplicitNotebook(
      youtubeTab.tabId,
      destructiveConfig.notebookTitle,
    )
    const feedback = await waitForImportFeedback(
      youtubeTab.tabId,
      '#porter-playlist-chip-host .porter-chip-btn',
    )
    if (feedback !== 'added') {
      throw new Error(
        `Destructive playlist import to ${JSON.stringify(selectedNotebook.selectedNotebookTitle)} ended as ${feedback}`,
      )
    }
    const source = porterBackground.requirePlaylistEntries(
      await porterBackground.waitForCapturedSourceAfter(sourceDocsBefore, {
        canonicalUrl: destructiveConfig.url,
        kind: 'playlist',
      }),
      destructiveConfig.expectedVideoIds,
    )
    const queueEvidence = await porterBackground.requireFreshQueueJobsForSourceTarget(
      source.id,
      selectedNotebook.notebookId,
      [`${source.id}:toc`, ...source.videoIds.map((videoId) => `youtube:${videoId}`)],
      queueJobsBefore,
    )
    const queueJobs = queueEvidence.currentRunJobs.map((evidence) => evidence.job)
    destructive = {
      selectedNotebookTitle: selectedNotebook.selectedNotebookTitle,
      notebookId: selectedNotebook.notebookId,
      finalState: 'added',
      source,
      queueJobs,
      queueEvidence,
      backgroundDiagnostics: porterBackground.diagnostics(),
    }
  } else {
    await runAgentBrowserBatch(
      `tab ${youtubeTab.tabId}`,
      batchEval(
        "document.querySelector('#porter-playlist-chip-host .porter-chip-btn')?.click(); 'closed'",
      ),
      'wait 500',
    )
  }
  const closed = await readMenuState(youtubeTab.tabId, PLAYLIST_CHIP_HOST_SELECTOR)
  if (closed.expanded !== 'false' || closed.menu) {
    throw new Error(`Porter playlist menu did not close correctly: ${JSON.stringify(closed)}`)
  }
  return {
    notebookTab,
    activeNotebookLmTab: {
      href: notebookTab.href,
      title: notebookTab.title,
      accountUi: notebookTab.accountUi,
    },
    rootMenuItems: root.items,
    chooserItems: chooser.items,
    chooserCaptions: chooser.captions,
    notebookRows: notebookRows.map((row) => row.title),
    closed: true,
    ...(destructive === undefined ? {} : { destructive }),
  }
}

function consoleMessages(value: unknown): readonly ConsoleMessage[] {
  if (typeof value !== 'object' || value === null) return []
  const messages = (value as { messages?: unknown }).messages
  if (!Array.isArray(messages)) return []
  return messages.filter((message): message is ConsoleMessage => {
    if (typeof message !== 'object' || message === null) return false
    const candidate = message as ConsoleMessage
    return typeof candidate.text === 'string' || typeof candidate.type === 'string'
  })
}

function diagnostics(state: YouTubeState | undefined, messages: readonly ConsoleMessage[]): string {
  return JSON.stringify(
    {
      state,
      console: messages,
    },
    null,
    2,
  )
}

async function inspectScenario(scenario: Scenario): Promise<void> {
  const playlistScenario =
    scenario.name === 'youtube-playlist' || scenario.name === 'youtube-playlist-destructive'
  const youtubeTab = await openIsolatedYouTubeTab(scenario.url)
  try {
    const state = parseEvalState(
      await runAgentBrowserBatch(
        `tab ${youtubeTab.tabId}`,
        'console --clear',
        `wait ${WAIT_MS}`,
        batchEval(`(() => {
          const pageUrl = new URL(location.href)
          const playlistListId = pageUrl.pathname === '/playlist' ? pageUrl.searchParams.get('list') : null
          const playlistCanonicalUrl =
            playlistListId === null || playlistListId === ''
              ? null
              : 'https://www.youtube.com/playlist?list=' + playlistListId
          const playlistButton = document.querySelector('#porter-playlist-chip-host .porter-chip-btn')
          return JSON.stringify({
            href: location.href,
            title: document.title,
            marker: document.documentElement.dataset.porterYoutubeInpage ?? null,
            style: document.getElementById('porter-inpage-style') !== null,
            chip: document.getElementById('porter-watch-chip-host') !== null,
            watchActions: ${JSON.stringify(WATCH_ACTION_SELECTORS)}.some((selector) => document.querySelector(selector) !== null),
            playlistHeader: ${JSON.stringify(PLAYLIST_HEADER_SELECTORS)}.some((selector) => document.querySelector(selector) !== null),
            playlistChip: document.getElementById('porter-playlist-chip-host') !== null,
            playlistListId,
            playlistCanonicalUrl,
            playlistButtonUrl: playlistButton?.getAttribute('data-porter-playlist-url') ?? null,
            playlistButtonLabel: playlistButton?.textContent?.trim() ?? null,
            playlistEntries: document.querySelectorAll('ytd-playlist-video-renderer').length,
            tiles: document.querySelectorAll(${JSON.stringify(TILE_SELECTOR)}).length,
            porterButtons: document.querySelectorAll('.porter-hover-add').length,
            body: document.body?.innerText?.slice(0, 240) ?? '',
          })
        })()`),
      ),
    )
    let interaction: WatchInteractionState | PlaylistInteractionState | undefined
    let interactionError: string | undefined
    if (scenario.name === 'youtube-watch') {
      interaction = await runWatchInteraction(youtubeTab)
    }
    if (playlistScenario) {
      try {
        interaction = await runPlaylistInteraction(youtubeTab, scenario.destructivePlaylist)
      } catch (error) {
        interactionError = String(error)
      }
    }
    const messages = consoleMessages(
      await runAgentBrowserBatch(`tab ${youtubeTab.tabId}`, 'console'),
    )
    const failures: string[] = []

    if (!state.href.startsWith('https://www.youtube.com/')) {
      failures.push(`redirected away from YouTube: ${state.href}`)
    }
    if (state.marker !== 'loaded') failures.push('content script marker is missing')
    if (state.tiles > 0 && state.porterButtons === 0) {
      failures.push('YouTube tiles found but no NotebookLM hover buttons were injected')
    }
    if (!state.style) failures.push('content-script stylesheet is missing')

    if (scenario.name === 'youtube-home' && new URL(state.href).pathname !== '/') {
      failures.push(`homepage path is ${new URL(state.href).pathname}`)
    }
    if (scenario.name === 'youtube-watch' && state.watchActions && !state.chip) {
      failures.push('watch action bar exists but NotebookLM chip is missing')
    }
    if (playlistScenario) {
      const playlistUrl = new URL(state.href)
      if (playlistUrl.pathname !== '/playlist') {
        failures.push(`playlist path is ${playlistUrl.pathname}`)
      }
      if (state.playlistListId === null || state.playlistListId === '') {
        failures.push('playlist canonical list query is missing')
      }
      if (!state.playlistHeader) {
        failures.push('playlist header action container is missing')
      } else if (!state.playlistChip) {
        failures.push(
          'playlist header action container exists but NotebookLM playlist chip is missing',
        )
      }
      if (
        state.playlistChip &&
        state.playlistCanonicalUrl !== null &&
        state.playlistButtonUrl !== state.playlistCanonicalUrl
      ) {
        failures.push(
          `playlist button URL is ${JSON.stringify(
            state.playlistButtonUrl,
          )}, expected ${state.playlistCanonicalUrl}`,
        )
      }
      if (state.playlistChip && state.playlistButtonLabel !== 'Add to NotebookLM') {
        failures.push(
          `playlist button label is ${JSON.stringify(
            state.playlistButtonLabel,
          )}, expected "Add to NotebookLM"`,
        )
      }
      if (scenario.destructivePlaylist !== undefined) {
        const expectedCanonical = canonicalPlaylistUrlFromInput(scenario.destructivePlaylist.url)
        if (state.playlistCanonicalUrl !== expectedCanonical) {
          failures.push(
            `destructive playlist canonical URL is ${JSON.stringify(
              state.playlistCanonicalUrl,
            )}, expected ${expectedCanonical}`,
          )
        }
      }
      if (interactionError !== undefined) {
        failures.push(`playlist interaction failed: ${interactionError}`)
      }
    }
    const report = {
      scenario: scenario.name,
      url: scenario.url,
      temporaryTabId: youtubeTab.tabId,
      destructivePlaylist: scenario.destructivePlaylist !== undefined,
      passed: failures.length === 0,
      state,
      ...(interaction !== undefined ? { interaction } : {}),
      ...(interactionError !== undefined ? { interactionError } : {}),
      console: messages,
      ...(failures.length > 0 ? { failures } : {}),
    }
    console.log(JSON.stringify(report, null, 2))

    if (failures.length > 0) {
      throw new Error(
        `${scenario.name} failed: ${failures.join('; ')}\n${diagnostics(state, messages)}`,
      )
    }
  } finally {
    await closeIsolatedYouTubeTab(youtubeTab)
  }
}

async function main(): Promise<void> {
  console.log(`Attaching to existing Chrome via CDP ${cdpTarget}; no browser will be launched.`)
  if (reloadInstalledExtension) {
    const porterBackground = await getPorterBackground()
    await porterBackground.reloadExtension()
    porterBackground.close()
    porterBackgroundConnection = undefined
    const reloadSettled = Promise.withResolvers<void>()
    setTimeout(reloadSettled.resolve, 1_000)
    await reloadSettled.promise
    console.log('Reloaded the installed Porter extension before opening isolated YouTube tabs.')
  }
  if (destructivePlaylist === undefined) {
    console.log(
      JSON.stringify(
        {
          scenario: 'youtube-playlist-destructive',
          skipped: true,
          destructivePlaylist: false,
          missingEnv: [
            'YOUTUBE_E2E_DESTRUCTIVE_PLAYLIST_URL',
            'YOUTUBE_E2E_TEST_NOTEBOOK_TITLE',
            'YOUTUBE_E2E_DESTRUCTIVE_PLAYLIST_ITEM_COUNT',
            'YOUTUBE_E2E_DESTRUCTIVE_PLAYLIST_VIDEO_IDS',
          ],
          message:
            'Set YOUTUBE_E2E_DESTRUCTIVE_PLAYLIST_URL, YOUTUBE_E2E_TEST_NOTEBOOK_TITLE, YOUTUBE_E2E_DESTRUCTIVE_PLAYLIST_ITEM_COUNT, and YOUTUBE_E2E_DESTRUCTIVE_PLAYLIST_VIDEO_IDS to enable destructive playlist routing.',
        },
        null,
        2,
      ),
    )
  }
  const failures: string[] = []
  try {
    for (const scenario of scenarios) {
      try {
        // oxlint-disable-next-line no-await-in-loop
        await inspectScenario(scenario)
      } catch (error) {
        const message = `${scenario.name}: ${String(error)}`
        failures.push(message)
        console.error(message)
      }
    }
    if (failures.length > 0) {
      throw new Error(`YouTube E2E failed for ${failures.length} scenario(s).`)
    }
    console.log('YouTube E2E passed: homepage, watch page, and playlist page.')
  } finally {
    porterBackgroundConnection?.close()
  }
}

await main()
