import { Effect } from 'effect'
import { isValidConvexUrl, normalizeConvexUrl } from './convex/api'
import type { NblmAccount } from './accounts/parse'
import type { StorageError } from './fx/errors'
import { kvSlot } from './fx/kv-slot'
import { Kv } from './fx/services'
import { isSiteId, type SiteId } from './model/types'
import { emptyStickyRoutes, type StickyRouteMap, type StickyTarget } from './routing/sticky'

const KEY = 'porter/settings'

/** The last successful NotebookLM destination for each captured source site. */
export type NotebookTargets = Partial<Record<SiteId, string>>

/**
 * The most recently created or successfully targeted notebook for one
 * NotebookLM account identity (keyed by observed email). Authuser is the
 * slot at record time; selection still validates the id against the active
 * catalog so a reassigned slot cannot leak another identity's notebook.
 */
export interface LatestNotebook {
  readonly notebookId: string
  readonly authuser: number
  readonly email: string
  readonly updatedAt: string
}

/** email → latest notebook for that NotebookLM account identity. */
export type LatestNotebookMap = Record<string, LatestNotebook>

/**
 * Cross-cutting extension settings: discovered NotebookLM Google accounts
 * to target for ingest.
 */
export interface PorterSettings {
  nblmAuthuser: number
  accounts: NblmAccount[]
  /** Remembered destination IDs. The popup validates each against the active account's fresh list. */
  notebookTargets: NotebookTargets
  /**
   * Sticky routing (design: remember the last notebook + account a site or
   * web domain successfully delivered to). Superset of `notebookTargets` —
   * carries the account and a timestamp, and keys `web` captures by
   * hostname — see `src/core/routing/sticky.ts`.
   */
  stickyRoutes: StickyRouteMap
  /**
   * Per-account latest notebook (create or successful send). Background-only
   * write; not accepted from popup settings patches.
   */
  latestNotebooks: LatestNotebookMap
  /** When true, every freshly captured doc is immediately exported into the local Obsidian vault folder tree, not just on explicit request. */
  autoExportVault: boolean
  /** Google OAuth Client ID (Chrome Extension type) for Drive backup. */
  driveClientId?: string
  /**
   * Optional Convex deployment URL (https) enabling the remote profile feed
   * and the cloud-mirrored Kv layer. Absent = fully local, zero Convex
   * network — today's default behavior.
   */
  convexUrl?: string
}

export type SettingsPatch = Partial<PorterSettings>

export const DEFAULT_SETTINGS: PorterSettings = {
  nblmAuthuser: 0,
  accounts: [],
  notebookTargets: {},
  stickyRoutes: emptyStickyRoutes(),
  latestNotebooks: {},
  autoExportVault: false,
}

export function emptyLatestNotebooks(): LatestNotebookMap {
  return {}
}

/** Records (or overwrites) the latest notebook for one account email identity. */
export function recordLatestNotebook(
  map: LatestNotebookMap,
  entry: LatestNotebook,
): LatestNotebookMap {
  const email = entry.email.trim().toLowerCase()
  if (email === '' || entry.notebookId.trim() === '') return map
  return {
    ...map,
    [email]: {
      notebookId: entry.notebookId,
      authuser: entry.authuser,
      email: entry.email.trim(),
      updatedAt: entry.updatedAt,
    },
  }
}

/**
 * The latest notebook id for this account identity when it still belongs to
 * the freshly listed catalog. Email is the durable key; authuser must match
 * the active slot so a reassigned positional account cannot claim another
 * identity's memory even if emails were somehow confused in storage.
 */
export function preferredLatestNotebookId(
  map: LatestNotebookMap | undefined,
  account: { readonly authuser: number; readonly email: string },
  notebooks: readonly { id: string }[],
): string | undefined {
  if (map === undefined) return undefined
  const email = account.email.trim().toLowerCase()
  if (email === '') return undefined
  const latest = map[email]
  if (latest === undefined) return undefined
  if (latest.authuser !== account.authuser) return undefined
  if (!notebooks.some((notebook) => notebook.id === latest.notebookId)) return undefined
  return latest.notebookId
}

const SETTING_KEYS = new Set<keyof PorterSettings>([
  'nblmAuthuser',
  'accounts',
  'notebookTargets',
  'autoExportVault',
  'driveClientId',
  'convexUrl',
])

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function hasOnlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Reflect.ownKeys(value).every((key) => typeof key === 'string' && allowed.includes(key))
}

function decodeAuthuser(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

function decodeAccount(value: unknown): NblmAccount | undefined {
  if (!isRecord(value)) return undefined
  if (!Object.hasOwn(value, 'authuser') || !Object.hasOwn(value, 'email')) return undefined
  const authuser = decodeAuthuser(value.authuser)
  if (authuser === undefined || typeof value.email !== 'string' || !value.email.trim())
    return undefined
  return { authuser, email: value.email }
}

function decodeAccounts(value: unknown, strict: boolean): NblmAccount[] | undefined {
  if (!Array.isArray(value)) return undefined
  const accounts: NblmAccount[] = []
  for (const candidate of value) {
    if (strict && (!isRecord(candidate) || !hasOnlyKeys(candidate, ['authuser', 'email'])))
      return undefined
    const account = decodeAccount(candidate)
    if (account === undefined) {
      if (strict) return undefined
      continue
    }
    accounts.push(account)
  }
  return accounts
}

function decodeNotebookTargets(value: unknown, strict: boolean): NotebookTargets | undefined {
  if (!isRecord(value)) return undefined
  const targets: NotebookTargets = {}
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') {
      if (strict) return undefined
      continue
    }
    const site = key
    const notebookId = value[site]
    if (!isSiteId(site)) {
      if (strict) return undefined
      continue
    }
    if (typeof notebookId !== 'string' || !notebookId.trim()) {
      if (strict) return undefined
      continue
    }
    targets[site] = notebookId
  }
  return targets
}

function decodeStickyTarget(value: unknown): StickyTarget | undefined {
  if (!isRecord(value)) return undefined
  const authuser = decodeAuthuser(value.authuser)
  if (
    authuser === undefined ||
    typeof value.notebookId !== 'string' ||
    !value.notebookId.trim() ||
    typeof value.updatedAt !== 'string' ||
    !value.updatedAt.trim()
  )
    return undefined
  return { notebookId: value.notebookId, authuser, updatedAt: value.updatedAt }
}

function decodeStickyRoutes(value: unknown): StickyRouteMap {
  if (!isRecord(value)) return emptyStickyRoutes()
  const routes: StickyRouteMap = {}
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') continue
    const target = decodeStickyTarget(value[key])
    if (target !== undefined) routes[key] = target
  }
  return routes
}

function decodeLatestNotebook(value: unknown): LatestNotebook | undefined {
  if (!isRecord(value)) return undefined
  const authuser = decodeAuthuser(value.authuser)
  if (
    authuser === undefined ||
    typeof value.notebookId !== 'string' ||
    !value.notebookId.trim() ||
    typeof value.email !== 'string' ||
    !value.email.trim() ||
    typeof value.updatedAt !== 'string' ||
    !value.updatedAt.trim()
  ) {
    return undefined
  }
  return {
    notebookId: value.notebookId,
    authuser,
    email: value.email,
    updatedAt: value.updatedAt,
  }
}

function decodeLatestNotebooks(value: unknown): LatestNotebookMap {
  if (!isRecord(value)) return emptyLatestNotebooks()
  const map: LatestNotebookMap = {}
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') continue
    const entry = decodeLatestNotebook(value[key])
    if (entry === undefined) continue
    map[key.trim().toLowerCase()] = entry
  }
  return map
}

function emptySettings(): PorterSettings {
  return {
    nblmAuthuser: 0,
    accounts: [],
    notebookTargets: {},
    stickyRoutes: emptyStickyRoutes(),
    latestNotebooks: emptyLatestNotebooks(),
    autoExportVault: false,
  }
}

/** Strictly validates a popup-originated partial settings update. */
export function decodeSettingsPatch(value: unknown): SettingsPatch | undefined {
  if (
    !isRecord(value) ||
    !Reflect.ownKeys(value).every(
      (key) => typeof key === 'string' && SETTING_KEYS.has(key as keyof PorterSettings),
    )
  )
    return undefined

  const patch: SettingsPatch = {}
  if (Object.hasOwn(value, 'nblmAuthuser')) {
    const nblmAuthuser = decodeAuthuser(value.nblmAuthuser)
    if (nblmAuthuser === undefined) return undefined
    patch.nblmAuthuser = nblmAuthuser
  }
  if (Object.hasOwn(value, 'accounts')) {
    const accounts = decodeAccounts(value.accounts, true)
    if (accounts === undefined) return undefined
    patch.accounts = accounts
  }
  if (Object.hasOwn(value, 'notebookTargets')) {
    const notebookTargets = decodeNotebookTargets(value.notebookTargets, true)
    if (notebookTargets === undefined) return undefined
    patch.notebookTargets = notebookTargets
  }
  if (Object.hasOwn(value, 'autoExportVault')) {
    if (typeof value.autoExportVault !== 'boolean') return undefined
    patch.autoExportVault = value.autoExportVault
  }
  if (Object.hasOwn(value, 'driveClientId')) {
    if (typeof value.driveClientId !== 'string') return undefined
    patch.driveClientId = value.driveClientId
  }
  if (Object.hasOwn(value, 'convexUrl')) {
    if (typeof value.convexUrl !== 'string') return undefined
    patch.convexUrl = value.convexUrl
  }
  return patch
}

/** Recovers valid stored settings fields while discarding legacy junk. */
export function decodeStoredSettings(value: unknown): PorterSettings {
  if (!isRecord(value)) return emptySettings()

  const nblmAuthuser =
    decodeAuthuser(Object.hasOwn(value, 'nblmAuthuser') ? value.nblmAuthuser : undefined) ?? 0
  const accounts =
    decodeAccounts(Object.hasOwn(value, 'accounts') ? value.accounts : undefined, false) ?? []
  const notebookTargets =
    decodeNotebookTargets(
      Object.hasOwn(value, 'notebookTargets') ? value.notebookTargets : undefined,
      false,
    ) ?? {}
  const stickyRoutes = decodeStickyRoutes(
    Object.hasOwn(value, 'stickyRoutes') ? value.stickyRoutes : undefined,
  )
  const latestNotebooks = decodeLatestNotebooks(
    Object.hasOwn(value, 'latestNotebooks') ? value.latestNotebooks : undefined,
  )
  const autoExportVault =
    Object.hasOwn(value, 'autoExportVault') && typeof value.autoExportVault === 'boolean'
      ? value.autoExportVault
      : false
  return {
    nblmAuthuser,
    accounts,
    notebookTargets,
    stickyRoutes,
    latestNotebooks,
    autoExportVault,
    ...(Object.hasOwn(value, 'driveClientId') && typeof value.driveClientId === 'string'
      ? { driveClientId: value.driveClientId }
      : {}),
    ...(Object.hasOwn(value, 'convexUrl') && typeof value.convexUrl === 'string'
      ? { convexUrl: value.convexUrl }
      : {}),
  }
}

/**
 * Keeps a manual choice when it belongs to the freshly listed account;
 * otherwise uses a remembered destination only when every captured site
 * agrees on the same valid target, then falls back to the first currently
 * listed notebook. Stored IDs are never trusted on their own, so a target
 * from another account cannot leak into an ingest.
 */
export function resolveNotebookTarget(
  notebooks: readonly { id: string }[],
  docs: readonly { site: SiteId }[],
  targets: NotebookTargets,
  currentId = '',
): string {
  if (notebooks.some((notebook) => notebook.id === currentId)) return currentId

  const remembered: string[] = []
  for (const doc of docs) {
    const target = targets[doc.site]
    if (target === undefined || !notebooks.some((notebook) => notebook.id === target)) break
    remembered.push(target)
  }
  if (remembered.length === docs.length && new Set(remembered).size === 1)
    return remembered[0] ?? ''

  return notebooks[0]?.id ?? ''
}

/** Normalizes to a usable https deployment URL, or undefined when unset/invalid. */
export function sanitizeConvexUrl(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const trimmed = value.trim()
  if (trimmed === '' || !isValidConvexUrl(trimmed)) return undefined
  return normalizeConvexUrl(trimmed)
}

/** The single read path for the optional Convex URL — stored junk never leaks out. */
export function convexUrlFromSettings(settings: PorterSettings): string | undefined {
  return sanitizeConvexUrl(settings.convexUrl)
}

/** Returns a patch that records one notebook as the successful destination for each site. */
export function notebookTargetPatch(
  current: NotebookTargets,
  sites: readonly SiteId[],
  notebookId: string,
): NotebookTargets {
  const next = { ...current }
  for (const site of sites) next[site] = notebookId
  return next
}

const settingsSlot = kvSlot<PorterSettings>(KEY, emptySettings, decodeStoredSettings)

export function getSettings(): Effect.Effect<PorterSettings, StorageError, Kv> {
  return settingsSlot.load()
}

export function updateSettings(
  patch: SettingsPatch,
): Effect.Effect<PorterSettings, StorageError, Kv> {
  return Effect.gen(function* () {
    const current = yield* getSettings()
    const next: PorterSettings = { ...current, ...patch }
    // convexUrl is validated on write: an empty or non-https value clears it.
    if ('convexUrl' in patch) {
      const cleaned = sanitizeConvexUrl(patch.convexUrl)
      if (cleaned === undefined) delete next.convexUrl
      else next.convexUrl = cleaned
    }
    yield* settingsSlot.save(next)
    return next
  })
}
