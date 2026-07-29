import type { JSX } from 'preact'
import type { SiteId } from '../core/model/types'

/* Shared currentColor icon set — one stroke weight (~1.3) across the surface,
   states come from CSS color, never from separate assets. */

interface IconProps {
  size?: number
  class?: string
}

export const ChevronRightIcon = ({ size = 12, class: cls }: IconProps) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    class={cls}
    aria-hidden="true"
  >
    <path
      d="M6 4L10 8L6 12"
      stroke="currentColor"
      stroke-width="1.3"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  </svg>
)

export const RefreshIcon = ({ size = 14, class: cls }: IconProps) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    class={cls}
    aria-hidden="true"
  >
    <path
      d="M13 8A5 5 0 1 1 11.5 4.3"
      stroke="currentColor"
      stroke-width="1.3"
      stroke-linecap="round"
    />
    <path
      d="M13 3.5V6.5H10"
      stroke="currentColor"
      stroke-width="1.3"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  </svg>
)

export const DownloadIcon = ({ size = 14, class: cls }: IconProps) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    class={cls}
    aria-hidden="true"
  >
    <path
      d="M8 2.5V9.5M8 9.5L5.2 6.7M8 9.5L10.8 6.7"
      stroke="currentColor"
      stroke-width="1.3"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
    <path
      d="M3.5 11.5V12.5C3.5 12.7761 3.72386 13 4 13H12C12.2761 13 12.5 12.7761 12.5 12.5V11.5"
      stroke="currentColor"
      stroke-width="1.3"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  </svg>
)

export const GlobeIcon = ({ size = 14, class: cls }: IconProps) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    class={cls}
    aria-hidden="true"
  >
    <circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.3" />
    <path
      d="M8 2C5.9 3.8 5.9 12.2 8 14C10.1 12.2 10.1 3.8 8 2Z"
      stroke="currentColor"
      stroke-width="1.3"
      stroke-linejoin="round"
    />
    <path d="M2.3 8H13.7" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" />
  </svg>
)

export const CloseIcon = ({ size = 14, class: cls }: IconProps) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    class={cls}
    aria-hidden="true"
  >
    <path
      d="M4.5 4.5L11.5 11.5M11.5 4.5L4.5 11.5"
      stroke="currentColor"
      stroke-width="1.3"
      stroke-linecap="round"
    />
  </svg>
)

const YoutubeIcon = ({ size = 12, class: cls }: IconProps) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    class={cls}
    aria-hidden="true"
  >
    <rect
      x="1.2"
      y="3.2"
      width="13.6"
      height="9.6"
      rx="2"
      stroke="currentColor"
      stroke-width="1.3"
    />
    <path d="M6.6 5.6V10.4L10.8 8L6.6 5.6Z" fill="currentColor" />
  </svg>
)

const XSiteIcon = ({ size = 12, class: cls }: IconProps) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    class={cls}
    aria-hidden="true"
  >
    <path
      d="M3 2.5L13 13.5M13 2.5L3 13.5"
      stroke="currentColor"
      stroke-width="1.3"
      stroke-linecap="round"
    />
  </svg>
)

const RedditIcon = ({ size = 12, class: cls }: IconProps) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    class={cls}
    aria-hidden="true"
  >
    <circle cx="8" cy="9.3" r="4.3" stroke="currentColor" stroke-width="1.3" />
    {/* ears are filled: at a 1.1 radius a 1.3 stroke would close them into blobs */}
    <circle cx="3.2" cy="9.3" r="1.5" fill="currentColor" />
    <circle cx="12.8" cy="9.3" r="1.5" fill="currentColor" />
    <path d="M8 5V2.1" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" />
    <circle cx="8" cy="1.6" r="1" fill="currentColor" />
  </svg>
)

const HackernewsIcon = ({ size = 12, class: cls }: IconProps) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    class={cls}
    aria-hidden="true"
  >
    <rect
      x="1.2"
      y="1.2"
      width="13.6"
      height="13.6"
      rx="2"
      stroke="currentColor"
      stroke-width="1.3"
    />
    <path
      d="M5 4.5L8 8.3M11 4.5L8 8.3M8 8.3V11.8"
      stroke="currentColor"
      stroke-width="1.3"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  </svg>
)

const SITE_ICONS: Record<SiteId, (props: IconProps) => JSX.Element> = {
  youtube: YoutubeIcon,
  x: XSiteIcon,
  reddit: RedditIcon,
  hackernews: HackernewsIcon,
  web: GlobeIcon,
}

export const SiteIcon = ({ site, size = 12, class: cls }: IconProps & { site: SiteId }) => {
  const Icon = SITE_ICONS[site]
  return <Icon size={size} {...(cls !== undefined ? { class: cls } : {})} />
}
