import type { Capturable, SourceAdapter } from '../types'
import { captureYoutube, isMixList } from './capture'
import { standaloneYoutubeVideo, youtubeVideoIdentity } from './video'

/**
 * Origins the in-page "Add to NotebookLM" content script (`youtube.content.ts`)
 * runs on — deliberately narrower than `hostMatch` below (the background
 * capture-permission set): the in-page menu/hover UI targets desktop
 * youtube.com only. `m.youtube.com` has a different DOM and `youtu.be` is a
 * redirector, not a UI surface — both out of scope for it.
 */
export const YOUTUBE_INPAGE_MATCHES = ['https://www.youtube.com/*'] as const

export const youtubeAdapter: SourceAdapter = {
  id: 'youtube',
  hostMatch: [
    'https://www.youtube.com/*',
    'https://youtube.com/*',
    'https://m.youtube.com/*',
    'https://youtu.be/*',
  ],
  detect(url: string): Capturable | null {
    const u = safeUrl(url)
    if (!u) return null
    const listId = u.searchParams.get('list')
    if (u.pathname === '/playlist' && listId) {
      return {
        identity: listId,
        kind: 'playlist',
        label: 'Capture this playlist',
        canEnrichTranscripts: true,
      }
    }
    if (listId && youtubeVideoIdentity(url) !== undefined) {
      const label = isMixList(listId)
        ? 'Capture this Mix (snapshot)'
        : "Capture this video's playlist"
      return { identity: listId, kind: 'playlist', label, canEnrichTranscripts: true }
    }
    const video = standaloneYoutubeVideo(url)
    if (video !== undefined) {
      return { identity: video.videoId, kind: 'video', label: 'Capture this video' }
    }
    return null
  },
  strategy: { mode: 'url', capture: (url, options) => captureYoutube(url, options ?? {}) },
}

function safeUrl(url: string): URL | null {
  try {
    return new URL(url)
  } catch {
    return null
  }
}
