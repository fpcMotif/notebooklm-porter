/**
 * Resolves an "Add to NotebookLM" capturable target from a DOM node inside a
 * YouTube tile — either a three-dot menu trigger or the tile itself (for the
 * hover affordance). Pure and DOM-read-only: no fetching, no adapter
 * dispatch, no mutation.
 *
 * YouTube renders the "same" kind of tile through several different,
 * undocumented internal web components depending on surface and rollout
 * bucket (confirmed live: `ytd-video-renderer` and the newer
 * `yt-lockup-view-model` both render ordinary organic video results side by
 * side on the same search results page). Rather than depending on a link
 * selector per tag, this resolves the URL uniformly from whichever anchor a
 * recognized tile happens to contain — keeping the one thing that actually
 * needs updating when YouTube's markup drifts to `TILE_TAGS`/
 * `EXCLUDED_ANCESTOR_TAGS` below.
 */
import { youtubeVideoIdentity } from './video'

export type InPageCaptureKind = 'video' | 'short' | 'playlist'

export interface InPageCapture {
  /**
   * Canonical URL to hand to `porter/capture-url`. For a video/short this
   * never carries an incidental `list=` param — YouTube attaches an
   * autoplay-mix continuation (`list=RD...`) to nearly every ordinary video
   * link, and the background's adapter treats *any* `list=` param as "capture
   * the whole playlist/Mix", so a tile click always means "just this item".
   */
  url: string
  kind: InPageCaptureKind
}

/** Whole-playlist/Mix result tiles — the only tags whose `list=` param is the point, not incidental. */
const PLAYLIST_TILE_TAGS = new Set([
  'ytd-playlist-renderer', // whole-playlist result tile
  'ytd-radio-renderer', // whole-Mix result tile
  'ytd-compact-playlist-renderer', // watch-page sidebar playlist tile
])

/**
 * Every tile container tag this resolver recognizes as "a single capturable
 * item" — video/short tiles plus the playlist tiles above. A newly observed
 * YouTube tag is a one-line addition here. Ads, channel cards, and other
 * non-capturable containers are listed in `EXCLUDED_ANCESTOR_TAGS` and always
 * win, even over a tag below.
 */
export const TILE_TAGS = [
  'ytd-rich-item-renderer', // home feed grid tile
  'ytd-video-renderer', // search/subscriptions video tile (legacy component)
  'ytd-compact-video-renderer', // watch-page up-next/related sidebar tile
  'ytd-playlist-panel-video-renderer', // watch-page playlist-panel entry
  'ytd-playlist-video-renderer', // playlist-page video tile
  'ytd-reel-item-renderer', // Shorts shelf tile (legacy component)
  'ytm-shorts-lockup-view-model-v2', // Shorts shelf tile (current component)
  'ytm-shorts-lockup-view-model',
  'yt-lockup-view-model', // unified video tile (current component; also used for ads — see EXCLUDED_ANCESTOR_TAGS)
  ...PLAYLIST_TILE_TAGS,
] as const

/** Ad slots and non-video cards — excluded even when a `TILE_TAGS` element matches inside one. */
const EXCLUDED_ANCESTOR_TAGS = [
  'ytd-ad-slot-renderer',
  'ytd-in-feed-ad-layout-renderer',
  'ytd-display-ad-renderer',
  'ytd-promoted-sparkles-web-renderer',
  'ytd-search-pyv-renderer',
  'ytd-channel-renderer',
  'ytd-grid-channel-renderer',
  'ytd-mini-channel-renderer',
] as const

const TILE_SELECTOR = TILE_TAGS.join(',')
const EXCLUDED_SELECTOR = EXCLUDED_ANCESTOR_TAGS.join(',')

/**
 * Given a node inside (or being) a YouTube tile, returns its capturable URL
 * and kind, or `undefined` if it isn't inside a recognized, non-excluded
 * tile, or the tile has no capturable YouTube link.
 */
export function resolveInPageCapture(el: Element): InPageCapture | undefined {
  const tile = el.closest(TILE_SELECTOR)
  if (tile === null || tile.closest(EXCLUDED_SELECTOR) !== null) return undefined
  return resolveTileCapture(tile)
}

function resolveTileCapture(tile: Element): InPageCapture | undefined {
  const isPlaylistTile = PLAYLIST_TILE_TAGS.has(tile.tagName.toLowerCase())
  for (const anchor of tile.querySelectorAll('a[href]')) {
    const href = anchor.getAttribute('href')
    if (href === null) continue
    const capture = isPlaylistTile ? classifyPlaylistHref(href) : classifyVideoHref(href)
    if (capture !== undefined) return capture
  }
  return undefined
}

/** Resolves a possibly-relative href to an absolute URL, or `undefined` off-site (ad-redirect hrefs point elsewhere). */
function toYoutubeUrl(href: string): URL | undefined {
  let absolute: URL
  try {
    absolute = new URL(href, 'https://www.youtube.com')
  } catch {
    return undefined
  }
  return absolute.hostname === 'www.youtube.com' || absolute.hostname === 'youtube.com'
    ? absolute
    : undefined
}

function classifyVideoHref(href: string): InPageCapture | undefined {
  const absolute = toYoutubeUrl(href)
  if (absolute === undefined) return undefined
  if (absolute.pathname === '/watch') {
    const identity = youtubeVideoIdentity(absolute.href)
    return identity === undefined ? undefined : { url: identity.url, kind: 'video' }
  }
  if (absolute.pathname.startsWith('/shorts/')) {
    const identity = youtubeVideoIdentity(absolute.href)
    return identity === undefined ? undefined : { url: identity.url, kind: 'short' }
  }
  return undefined
}

/** Mix/Radio tiles link via a `/watch` URL, not `/playlist` — either way the `list=` param is the tile's real identity. */
function classifyPlaylistHref(href: string): InPageCapture | undefined {
  const absolute = toYoutubeUrl(href)
  if (absolute === undefined) return undefined
  const listId = absolute.searchParams.get('list')
  if (listId === null) return undefined
  if (absolute.pathname === '/playlist' || absolute.pathname === '/watch') {
    return { url: `https://www.youtube.com/playlist?list=${listId}`, kind: 'playlist' }
  }
  return undefined
}

/**
 * Resolves the capturable target for the *current* desktop watch/shorts page
 * (watch action-bar chip). Same single-video identity rules as tile video
 * links — incidental mix `list=` is always stripped.
 */
export function resolveWatchPageCapture(pageUrl: string): InPageCapture | undefined {
  return classifyVideoHref(pageUrl)
}

/**
 * Resolves the capturable target for the *current* desktop playlist page
 * (playlist-header chip). The header is a whole-list target, so unlike tile
 * and watch-page links the `list=` param is the identity and every other
 * param (index, v, tracking) is dropped. Mix/Radio ids require a watch-page
 * video identity for their bounded snapshot, so this header cannot capture
 * them safely from a `/playlist` URL.
 */
export function resolvePlaylistPageCapture(pageUrl: string): InPageCapture | undefined {
  const absolute = toYoutubeUrl(pageUrl)
  if (absolute === undefined || absolute.pathname !== '/playlist') return undefined
  const listId = absolute.searchParams.get('list')
  if (listId === null || listId === '' || listId.startsWith('RD') || listId.startsWith('UL')) {
    return undefined
  }
  return { url: `https://www.youtube.com/playlist?list=${listId}`, kind: 'playlist' }
}
