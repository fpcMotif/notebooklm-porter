import { describe, expect, it } from 'vitest'
import {
  activeInPageAccount,
  planInPageAdd,
  preferredChooseNotebookId,
  type InPageAddContext,
} from './inpage-add'

const account = { authuser: 0, accountEmail: 'user@example.com' }
const notebooks = [
  { id: 'nb-a', title: 'A' },
  { id: 'nb-b', title: 'B' },
]

function ctx(overrides: Partial<InPageAddContext> = {}): InPageAddContext {
  return {
    url: 'https://www.youtube.com/watch?v=abcdefghijk',
    sourceTitle: 'Never Gonna Give You Up',
    account,
    notebooks,
    ...overrides,
  }
}

describe('planInPageAdd', () => {
  it('guides the user to connect when no account is bound', () => {
    expect(planInPageAdd('create', ctx({ account: undefined }))).toEqual({
      action: 'guide-connect',
    })
    expect(planInPageAdd('choose', ctx({ account: undefined, chosenNotebookId: 'nb-a' }))).toEqual({
      action: 'guide-connect',
    })
  })

  it('plans create-and-add with a default title from the source title', () => {
    expect(planInPageAdd('create', ctx())).toEqual({
      action: 'create-and-add',
      account,
      title: 'Never Gonna Give You Up',
      url: 'https://www.youtube.com/watch?v=abcdefghijk',
    })
  })

  it('plans choose-and-add for an explicit listed notebook', () => {
    expect(planInPageAdd('choose', ctx({ chosenNotebookId: 'nb-b' }))).toEqual({
      action: 'choose-and-add',
      target: { ...account, notebookId: 'nb-b' },
      url: 'https://www.youtube.com/watch?v=abcdefghijk',
    })
  })

  it('uses preferred notebook when choose has no explicit pick', () => {
    expect(planInPageAdd('choose', ctx({ preferredNotebookId: 'nb-a' }))).toEqual({
      action: 'choose-and-add',
      target: { ...account, notebookId: 'nb-a' },
      url: 'https://www.youtube.com/watch?v=abcdefghijk',
    })
  })

  it('asks for a notebook when choose has neither pick nor preferred', () => {
    expect(planInPageAdd('choose', ctx())).toEqual({ action: 'need-notebook' })
  })

  it('ignores a preferred id missing from the catalog', () => {
    expect(planInPageAdd('choose', ctx({ preferredNotebookId: 'gone' }))).toEqual({
      action: 'need-notebook',
    })
  })

  it('ignores an explicit pick missing from the catalog and does not fall back to preferred', () => {
    // Explicit pick that is stale still fails closed rather than silently
    // sending into sticky/latest — the chooser must show a fresh list.
    expect(
      planInPageAdd('choose', ctx({ chosenNotebookId: 'gone', preferredNotebookId: 'nb-a' })),
    ).toEqual({ action: 'need-notebook' })
  })
})

describe('preferredChooseNotebookId', () => {
  const pageUrl = 'https://www.youtube.com/watch?v=abcdefghijk'

  it('prefers sticky youtube route over latest when both are listed', () => {
    const id = preferredChooseNotebookId(
      {
        nblmAuthuser: 0,
        accounts: [{ authuser: 0, email: 'user@example.com' }],
        stickyRoutes: {
          youtube: {
            notebookId: 'nb-a',
            authuser: 0,
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        },
        latestNotebooks: {
          'user@example.com': {
            notebookId: 'nb-b',
            authuser: 0,
            email: 'user@example.com',
            updatedAt: '2026-01-02T00:00:00.000Z',
          },
        },
      },
      notebooks,
      pageUrl,
    )
    expect(id).toBe('nb-a')
  })

  it('falls back to latest when sticky is missing or not in the catalog', () => {
    const id = preferredChooseNotebookId(
      {
        nblmAuthuser: 0,
        accounts: [{ authuser: 0, email: 'user@example.com' }],
        stickyRoutes: {
          youtube: {
            notebookId: 'deleted',
            authuser: 0,
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        },
        latestNotebooks: {
          'user@example.com': {
            notebookId: 'nb-b',
            authuser: 0,
            email: 'user@example.com',
            updatedAt: '2026-01-02T00:00:00.000Z',
          },
        },
      },
      notebooks,
      pageUrl,
    )
    expect(id).toBe('nb-b')
  })

  it('returns undefined without an account or matching memory', () => {
    expect(
      preferredChooseNotebookId(
        {
          nblmAuthuser: 0,
          accounts: [],
          stickyRoutes: {},
          latestNotebooks: {},
        },
        notebooks,
        pageUrl,
      ),
    ).toBeUndefined()
  })
})

describe('activeInPageAccount', () => {
  it('returns the active binding or undefined', () => {
    expect(
      activeInPageAccount({
        nblmAuthuser: 1,
        accounts: [
          { authuser: 0, email: 'a@example.com' },
          { authuser: 1, email: 'b@example.com' },
        ],
      }),
    ).toEqual({ authuser: 1, accountEmail: 'b@example.com' })
    expect(activeInPageAccount({ nblmAuthuser: 0, accounts: [] })).toBeUndefined()
  })
})
