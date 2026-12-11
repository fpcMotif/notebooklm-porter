import { Effect } from 'effect'
import type { FetchError, HttpStatusError, ProtocolDrift, RpcRefused } from '../fx/errors'
import { IpcError, NotLoggedIn } from '../fx/errors'
import type { DebugLog, Http } from '../fx/services'
import { fetchSession, listNotebooks, type NblmSession } from '../ingest/rpc/client'

import type { NotebookLmAccountBinding, NotebookTarget } from './target'

export {
  accountBindingFor,
  notebookTargetFor,
  notebookTargetKey,
  sameAccountBinding,
  sameNotebookTarget,
  type NotebookLmAccountBinding,
  type NotebookTarget,
} from './target'

export interface AuthenticatedNotebookLmAccount {
  readonly authuser: number
  readonly email: string
  readonly session: NblmSession
}

export interface VerifiedNotebookTarget {
  readonly account: AuthenticatedNotebookLmAccount
  readonly target: NotebookTarget
}

export type BoundAccountAuthentication =
  | { readonly status: 'authenticated'; readonly account: AuthenticatedNotebookLmAccount }
  | { readonly status: 'account-changed' }

/** Re-authenticates an immutable stored binding without consulting current selection. */
export function authenticateBoundAccount(
  binding: NotebookLmAccountBinding,
): Effect.Effect<
  BoundAccountAuthentication,
  FetchError | HttpStatusError | NotLoggedIn,
  Http | DebugLog
> {
  return Effect.gen(function* () {
    if (binding.accountEmail.trim() === '') {
      return { status: 'account-changed' }
    }
    const session = yield* fetchSession(binding.authuser)
    if (
      session.email === undefined ||
      session.email.trim() === '' ||
      session.email !== binding.accountEmail
    ) {
      return { status: 'account-changed' }
    }
    return {
      status: 'authenticated',
      account: {
        authuser: binding.authuser,
        email: session.email,
        session,
      },
    }
  })
}

/** Re-authenticates an immutable target and proves current notebook membership. */
export function verifyNotebookTarget(
  target: NotebookTarget,
): Effect.Effect<
  VerifiedNotebookTarget,
  FetchError | HttpStatusError | IpcError | NotLoggedIn | ProtocolDrift | RpcRefused,
  Http | DebugLog
> {
  return Effect.gen(function* () {
    if (target.notebookId.trim() === '') {
      return yield* Effect.fail(
        new IpcError({ reason: 'Choose a notebook from the current account' }),
      )
    }
    const authentication = yield* authenticateBoundAccount(target)
    if (authentication.status === 'account-changed') {
      return yield* Effect.fail(new NotLoggedIn({ authuser: target.authuser }))
    }
    const notebooks = yield* listNotebooks(
      authentication.account.session,
      authentication.account.authuser,
    )
    if (!notebooks.some((notebook) => notebook.id === target.notebookId)) {
      return yield* Effect.fail(
        new IpcError({ reason: 'Choose a notebook from the current account' }),
      )
    }
    return {
      account: authentication.account,
      target: { ...target },
    }
  })
}
