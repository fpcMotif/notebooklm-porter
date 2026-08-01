/**
 * Pure plan for the watch-page Create / Choose flows. The content script
 * executes the resulting steps via existing Porter messages; this module only
 * decides *what* to do so the decision tree stays unit-tested.
 */
import {
  accountBindingFor,
  type NotebookLmAccountBinding,
  type NotebookTarget,
} from '../../accounts/ownership'
import { defaultNotebookTitle } from '../../notebooks/defaultTitle'
import {
  preferredLatestNotebookId,
  type LatestNotebookMap,
  type PorterSettings,
} from '../../settings'
import { resolveStickyNotebookTarget, type StickyRouteMap } from '../../routing/sticky'

export type InPageAddIntent = 'create' | 'choose'

export interface InPageAddContext {
  readonly url: string
  /** Display title used only for default notebook naming on create. */
  readonly videoTitle: string
  readonly account: NotebookLmAccountBinding | undefined
  /**
   * Explicit Choose pick. When absent on a choose intent, the plan falls back
   * to `preferredNotebookId` (sticky/latest) if that id is still listed.
   */
  readonly chosenNotebookId?: string
  /** Sticky/latest default validated against the active catalog. */
  readonly preferredNotebookId?: string
  readonly notebooks: readonly { readonly id: string }[]
}

export type InPageAddPlan =
  | { readonly action: 'guide-connect' }
  | { readonly action: 'need-notebook' }
  | {
      readonly action: 'create-and-add'
      readonly account: NotebookLmAccountBinding
      readonly title: string
      readonly url: string
    }
  | {
      readonly action: 'choose-and-add'
      readonly target: NotebookTarget
      readonly url: string
    }

/**
 * Decides the watch-chip Create/Choose pipeline. Capture always happens in
 * the executor before create/enqueue; the plan only encodes destination intent.
 */
export function planInPageAdd(intent: InPageAddIntent, ctx: InPageAddContext): InPageAddPlan {
  if (ctx.account === undefined) return { action: 'guide-connect' }

  if (intent === 'create') {
    return {
      action: 'create-and-add',
      account: ctx.account,
      title: defaultNotebookTitle([{ title: ctx.videoTitle }]),
      url: ctx.url,
    }
  }

  const notebookId = resolveChooseNotebookId(ctx)
  if (notebookId === undefined) return { action: 'need-notebook' }
  const target = {
    authuser: ctx.account.authuser,
    accountEmail: ctx.account.accountEmail,
    notebookId,
  }
  return { action: 'choose-and-add', target, url: ctx.url }
}

function resolveChooseNotebookId(ctx: InPageAddContext): string | undefined {
  const chosen = ctx.chosenNotebookId?.trim()
  if (chosen !== undefined && chosen !== '') {
    // Explicit pick is authoritative: stale ids fail closed (no silent sticky fallback).
    return ctx.notebooks.some((n) => n.id === chosen) ? chosen : undefined
  }
  const preferred = ctx.preferredNotebookId?.trim()
  if (
    preferred !== undefined &&
    preferred !== '' &&
    ctx.notebooks.some((n) => n.id === preferred)
  ) {
    return preferred
  }
  return undefined
}

/** Settings surface needed to resolve sticky then latest for Choose defaults. */
export interface ChooseDefaultSettings {
  readonly nblmAuthuser: number
  readonly accounts: PorterSettings['accounts']
  readonly stickyRoutes: StickyRouteMap
  readonly latestNotebooks: LatestNotebookMap
}

/**
 * Sticky YouTube route wins when it still maps to a catalog id on the active
 * account; otherwise the account-bound latest notebook. Never returns an id
 * missing from `notebooks`.
 */
export function preferredChooseNotebookId(
  settings: ChooseDefaultSettings,
  notebooks: readonly { readonly id: string }[],
  pageUrl: string,
): string | undefined {
  const sticky = resolveStickyNotebookTarget(settings, 'youtube', pageUrl)
  if (sticky !== undefined && notebooks.some((n) => n.id === sticky.notebookId)) {
    return sticky.notebookId
  }
  const binding = accountBindingFor(settings)
  if (binding === undefined) return undefined
  return preferredLatestNotebookId(
    settings.latestNotebooks,
    { authuser: binding.authuser, email: binding.accountEmail },
    notebooks,
  )
}

/** Active-account binding for the in-page flows, or undefined when disconnected. */
export function activeInPageAccount(
  settings: Pick<PorterSettings, 'nblmAuthuser' | 'accounts'>,
): NotebookLmAccountBinding | undefined {
  return accountBindingFor(settings)
}
