/**
 * Pure NotebookLM account-binding and notebook-target value types and helpers.
 * Kept separate from `ownership.ts` (which performs SW-side `fetchSession` and
 * `listNotebooks` RPC verification) so popup bundles never transitively pull
 * service-worker RPC modules.
 */
interface AccountBindingSettingsSnapshot {
  readonly nblmAuthuser: number
  readonly accounts: readonly {
    readonly authuser: number
    readonly email: string
  }[]
}

export interface NotebookLmAccountBinding {
  readonly authuser: number
  readonly accountEmail: string
}

export interface NotebookTarget extends NotebookLmAccountBinding {
  readonly notebookId: string
}

/** Canonical, collision-safe scope for durable work owned by one notebook target. */
export function notebookTargetKey(target: NotebookTarget): string {
  return JSON.stringify([
    'notebook-target:v1',
    target.authuser,
    target.accountEmail,
    target.notebookId,
  ])
}

/** Snapshots the observed identity for the active positional slot. */
export function accountBindingFor(
  settings: AccountBindingSettingsSnapshot,
): NotebookLmAccountBinding | undefined {
  const account = settings.accounts.find(
    (candidate) => candidate.authuser === settings.nblmAuthuser,
  )
  return account === undefined || account.email.trim() === ''
    ? undefined
    : { authuser: settings.nblmAuthuser, accountEmail: account.email }
}

/** Snapshots one concrete notebook under the active observed identity. */
export function notebookTargetFor(
  settings: AccountBindingSettingsSnapshot,
  notebookId: string,
): NotebookTarget | undefined {
  if (notebookId.trim() === '') return undefined
  const binding = accountBindingFor(settings)
  return binding === undefined ? undefined : { ...binding, notebookId }
}

export function sameAccountBinding(
  left: NotebookLmAccountBinding,
  right: NotebookLmAccountBinding,
): boolean {
  return left.authuser === right.authuser && left.accountEmail === right.accountEmail
}

export function sameNotebookTarget(left: NotebookTarget, right: NotebookTarget): boolean {
  return notebookTargetKey(left) === notebookTargetKey(right)
}
