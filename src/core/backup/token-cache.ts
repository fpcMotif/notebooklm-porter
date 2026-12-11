/**
 * Drive OAuth token cache — pure decision logic only (no `Kv`, no fetch).
 * `client.ts` persists a `CachedToken` after a successful interactive auth
 * (using `drive.ts`'s `expiresInSec`, previously thrown away) and consults
 * this module to decide whether to reuse it or run the interactive flow
 * again, and whether a failed Drive request means the token is dead.
 */

/** Reuse is refused this long before the real expiry, to absorb request latency. */
const SAFETY_MARGIN_MS = 60_000

export interface CachedToken {
  accessToken: string
  expiresAt: number
}

/**
 * Sentinel written on invalidation. `expiresAt: 0` makes `shouldReuse` fail
 * for any `now`, without needing `Kv` to support deleting a key.
 */
export const CLEARED_TOKEN_CACHE: CachedToken = { accessToken: '', expiresAt: 0 }

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/** Validates a stored Drive token cache entry, rejecting malformed or blank entries. */
export function decodeCachedToken(value: unknown): CachedToken | undefined {
  if (!isPlainRecord(value)) return undefined
  if (!Object.hasOwn(value, 'accessToken') || !Object.hasOwn(value, 'expiresAt')) return undefined
  if (
    typeof value.accessToken !== 'string' ||
    value.accessToken.trim() === '' ||
    typeof value.expiresAt !== 'number' ||
    !Number.isFinite(value.expiresAt)
  ) {
    return undefined
  }
  return { accessToken: value.accessToken, expiresAt: value.expiresAt }
}

/** True when `cached` is present and still valid at least `SAFETY_MARGIN_MS` past `now`. */
export function shouldReuse(cached: CachedToken | undefined, now: number): cached is CachedToken {
  const decoded = decodeCachedToken(cached)
  return decoded !== undefined && Number.isFinite(now) && now < decoded.expiresAt - SAFETY_MARGIN_MS
}

/** Builds the cache entry to persist right after a successful interactive auth. */
export function cacheFromAuthResult(
  accessToken: string,
  expiresInSec: number,
  now: number,
): CachedToken {
  return { accessToken, expiresAt: now + expiresInSec * 1000 }
}

/** Drive's signal that the bearer token is dead — expired, revoked, or malformed. */
export function isUnauthorizedStatus(status: number): boolean {
  return status === 401
}
