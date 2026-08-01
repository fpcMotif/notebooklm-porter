import { describe, expect, it } from 'vitest'
import { resolveInPageCapture, resolvePlaylistPageCapture, resolveWatchPageCapture } from './inpage'

/**
 * Fixtures below are trimmed, real DOM snapshots captured live from
 * youtube.com (search results + a Shorts shelf) unless a comment says
 * otherwise — see the issue's design notes. Only the structure this
 * resolver depends on (tags, ids, hrefs) is preserved.
 */

// Each test scopes its queries to its own freshly created `root`, so mounted
// fixtures are never queried across tests even though they aren't unmounted.
function mount(html: string): HTMLDivElement {
  const root = document.createElement('div')
  root.innerHTML = html
  document.body.appendChild(root)
  return root
}

describe('resolveInPageCapture', () => {
  it('resolves a legacy search-result video tile (ytd-video-renderer), stripping the incidental mix list param', () => {
    const root = mount(`
      <ytd-video-renderer>
        <div id="dismissible">
          <ytd-thumbnail>
            <a id="thumbnail" href="/watch?v=sF80I-TQiW0&list=RDsF80I-TQiW0&start_radio=1&pp=abc"></a>
          </ytd-thumbnail>
          <div id="details">
            <a id="video-title" href="/watch?v=sF80I-TQiW0&list=RDsF80I-TQiW0&start_radio=1&pp=abc"></a>
            <ytd-menu-renderer id="menu">
              <yt-icon-button id="button"><button id="button" aria-label="Action menu"></button></yt-icon-button>
            </ytd-menu-renderer>
          </div>
        </div>
      </ytd-video-renderer>
    `)
    const trigger = root.querySelector('ytd-menu-renderer button')
    expect(trigger).not.toBeNull()
    expect(resolveInPageCapture(trigger as Element)).toEqual({
      url: 'https://www.youtube.com/watch?v=sF80I-TQiW0',
      kind: 'video',
    })
  })

  it('resolves the hover affordance from the tile root itself, not just the menu trigger', () => {
    const root = mount(`
      <ytd-rich-item-renderer>
        <a id="thumbnail" href="/watch?v=abcdefghijk"></a>
      </ytd-rich-item-renderer>
    `)
    const tile = root.querySelector('ytd-rich-item-renderer')
    expect(resolveInPageCapture(tile as Element)).toEqual({
      url: 'https://www.youtube.com/watch?v=abcdefghijk',
      kind: 'video',
    })
  })

  it('resolves a Shorts shelf tile (ytm-shorts-lockup-view-model-v2) as kind "short"', () => {
    const root = mount(`
      <ytm-shorts-lockup-view-model-v2>
        <ytm-shorts-lockup-view-model>
          <a class="shortsLockupViewModelHostEndpoint reel-item-endpoint" href="/shorts/XXGN-xO_Wmg"></a>
        </ytm-shorts-lockup-view-model>
      </ytm-shorts-lockup-view-model-v2>
    `)
    const anchor = root.querySelector('a')
    expect(resolveInPageCapture(anchor as Element)).toEqual({
      url: 'https://www.youtube.com/watch?v=XXGN-xO_Wmg',
      kind: 'short',
    })
  })

  it('resolves a plain organic yt-lockup-view-model tile as a video, stripping its list param', () => {
    const root = mount(`
      <yt-lockup-view-model>
        <div class="ytLockupViewModelHost">
          <a class="ytLockupViewModelContentImage" href="/watch?v=Qyq3olBMWI0&list=PLPsZHoZ0uuorKaKyE69ShxwAj4X1Goa_U"></a>
        </div>
      </yt-lockup-view-model>
    `)
    const tile = root.querySelector('yt-lockup-view-model')
    expect(resolveInPageCapture(tile as Element)).toEqual({
      url: 'https://www.youtube.com/watch?v=Qyq3olBMWI0',
      kind: 'video',
    })
  })

  it('excludes an in-feed ad even though it wraps the same yt-lockup-view-model tile family', () => {
    const root = mount(`
      <ytd-ad-slot-renderer>
        <ytd-in-feed-ad-layout-renderer>
          <yt-lockup-view-model>
            <a href="https://www.googleadservices.com/pagead/aclk?ai=xyz"></a>
            <a href="/watch?v=avobhoGnqm4"></a>
          </yt-lockup-view-model>
        </ytd-in-feed-ad-layout-renderer>
      </ytd-ad-slot-renderer>
    `)
    const tile = root.querySelector('yt-lockup-view-model')
    expect(resolveInPageCapture(tile as Element)).toBeUndefined()
  })

  it('excludes a channel result card', () => {
    const root = mount(`
      <ytd-channel-renderer>
        <a class="channel-link" href="/@LofiGirl"></a>
      </ytd-channel-renderer>
    `)
    const tile = root.querySelector('ytd-channel-renderer')
    expect(resolveInPageCapture(tile as Element)).toBeUndefined()
  })

  it('resolves a whole-playlist result tile (ytd-playlist-renderer), keeping its list param', () => {
    // Constructed from YouTube's well-established renderer-family convention
    // (same `a#thumbnail[href]` shape verified live for ytd-video-renderer);
    // not itself a live capture.
    const root = mount(`
      <ytd-playlist-renderer>
        <a id="thumbnail" href="/playlist?list=PLPsZHoZ0uuorKaKyE69ShxwAj4X1Goa_U"></a>
      </ytd-playlist-renderer>
    `)
    const tile = root.querySelector('ytd-playlist-renderer')
    expect(resolveInPageCapture(tile as Element)).toEqual({
      url: 'https://www.youtube.com/playlist?list=PLPsZHoZ0uuorKaKyE69ShxwAj4X1Goa_U',
      kind: 'playlist',
    })
  })

  it('resolves a Mix/Radio tile (ytd-radio-renderer) whose own link is watch-shaped, as a playlist capture', () => {
    const root = mount(`
      <ytd-radio-renderer>
        <a id="thumbnail" href="/watch?v=sF80I-TQiW0&list=RDsF80I-TQiW0&start_radio=1"></a>
      </ytd-radio-renderer>
    `)
    const tile = root.querySelector('ytd-radio-renderer')
    expect(resolveInPageCapture(tile as Element)).toEqual({
      url: 'https://www.youtube.com/playlist?list=RDsF80I-TQiW0',
      kind: 'playlist',
    })
  })

  it("resolves a watch-page playlist-panel entry as a single video, not the panel's playlist", () => {
    const root = mount(`
      <ytd-playlist-panel-video-renderer>
        <a id="wc-endpoint" href="/watch?v=abcdefghijk&list=PLxyz&index=3"></a>
      </ytd-playlist-panel-video-renderer>
    `)
    const tile = root.querySelector('ytd-playlist-panel-video-renderer')
    expect(resolveInPageCapture(tile as Element)).toEqual({
      url: 'https://www.youtube.com/watch?v=abcdefghijk',
      kind: 'video',
    })
  })

  it('resolves a playlist-page video renderer as a single video, stripping its list/index params', () => {
    const root = mount(`
      <ytd-playlist-video-renderer>
        <a id="video-title" href="/watch?v=dQw4w9WgXcQ&list=PLxyz&index=3"></a>
      </ytd-playlist-video-renderer>
    `)
    const tile = root.querySelector('ytd-playlist-video-renderer')
    expect(resolveInPageCapture(tile as Element)).toEqual({
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      kind: 'video',
    })
  })

  it('returns undefined outside any recognized tile', () => {
    const root = mount(`<div><a href="/watch?v=abcdefghijk"></a></div>`)
    const div = root.querySelector('div')
    expect(resolveInPageCapture(div as Element)).toBeUndefined()
  })

  it('returns undefined for a tile with no youtube video/short/playlist anchor', () => {
    const root = mount(`
      <ytd-video-renderer>
        <a href="/@SomeChannel"></a>
      </ytd-video-renderer>
    `)
    const tile = root.querySelector('ytd-video-renderer')
    expect(resolveInPageCapture(tile as Element)).toBeUndefined()
  })

  it('ignores an absolute off-site href even inside a recognized tile', () => {
    const root = mount(`
      <ytd-video-renderer>
        <a href="https://example.com/watch?v=abcdefghijk"></a>
      </ytd-video-renderer>
    `)
    const tile = root.querySelector('ytd-video-renderer')
    expect(resolveInPageCapture(tile as Element)).toBeUndefined()
  })
})

describe('resolveWatchPageCapture', () => {
  it('resolves the current watch video and strips an incidental mix list param', () => {
    expect(
      resolveWatchPageCapture(
        'https://www.youtube.com/watch?v=sF80I-TQiW0&list=RDsF80I-TQiW0&start_radio=1',
      ),
    ).toEqual({
      url: 'https://www.youtube.com/watch?v=sF80I-TQiW0',
      kind: 'video',
    })
  })

  it('resolves a Shorts watch URL as kind short', () => {
    expect(resolveWatchPageCapture('https://www.youtube.com/shorts/XXGN-xO_Wmg')).toEqual({
      url: 'https://www.youtube.com/watch?v=XXGN-xO_Wmg',
      kind: 'short',
    })
  })

  it('returns undefined off the watch/shorts surface', () => {
    expect(resolveWatchPageCapture('https://www.youtube.com/playlist?list=PLxyz')).toBeUndefined()
    expect(resolveWatchPageCapture('https://www.youtube.com/')).toBeUndefined()
  })
})

describe('resolvePlaylistPageCapture', () => {
  it('resolves a playlist page to its canonical whole-list URL', () => {
    expect(
      resolvePlaylistPageCapture(
        'https://www.youtube.com/playlist?list=PLPsZHoZ0uuorKaKyE69ShxwAj4X1Goa_U',
      ),
    ).toEqual({
      url: 'https://www.youtube.com/playlist?list=PLPsZHoZ0uuorKaKyE69ShxwAj4X1Goa_U',
      kind: 'playlist',
    })
  })

  it('strips incidental params (index, video, tracking) from the playlist URL', () => {
    expect(
      resolvePlaylistPageCapture(
        'https://www.youtube.com/playlist?list=PLxyz&index=3&v=dQw4w9WgXcQ&pp=abc',
      ),
    ).toEqual({
      url: 'https://www.youtube.com/playlist?list=PLxyz',
      kind: 'playlist',
    })
  })

  it('does not offer a header target for a Mix/Radio list without its required watch video', () => {
    expect(
      resolvePlaylistPageCapture('https://www.youtube.com/playlist?list=RDsF80I-TQiW0'),
    ).toBeUndefined()
    expect(
      resolvePlaylistPageCapture('https://www.youtube.com/playlist?list=ULsF80I-TQiW0'),
    ).toBeUndefined()
  })

  it('returns undefined without a list param or off the playlist surface', () => {
    expect(resolvePlaylistPageCapture('https://www.youtube.com/playlist')).toBeUndefined()
    expect(resolvePlaylistPageCapture('https://www.youtube.com/playlist?list=')).toBeUndefined()
    expect(
      resolvePlaylistPageCapture('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLxyz'),
    ).toBeUndefined()
    expect(resolvePlaylistPageCapture('https://www.youtube.com/')).toBeUndefined()
    expect(resolvePlaylistPageCapture('https://example.com/playlist?list=PLxyz')).toBeUndefined()
  })
})
