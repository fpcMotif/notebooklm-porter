import { describe, expect, it } from 'vitest'
import { defaultNotebookTitle } from './defaultTitle'

describe('defaultNotebookTitle', () => {
  it('falls back to a generic title when there are no staged docs', () => {
    expect(defaultNotebookTitle([])).toBe('New notebook')
  })

  it('uses the first staged doc title', () => {
    expect(defaultNotebookTitle([{ title: 'The Unreasonable Effectiveness of C' }])).toBe(
      'The Unreasonable Effectiveness of C',
    )
  })

  it('ignores later docs and uses only the first', () => {
    expect(defaultNotebookTitle([{ title: 'First' }, { title: 'Second' }])).toBe('First')
  })

  it('trims surrounding whitespace', () => {
    expect(defaultNotebookTitle([{ title: '  Padded title  ' }])).toBe('Padded title')
  })

  it('falls back to a generic title when the first doc title is blank', () => {
    expect(defaultNotebookTitle([{ title: '   ' }])).toBe('New notebook')
  })

  it('truncates a long title with an ellipsis', () => {
    const title = 'x'.repeat(120)
    const result = defaultNotebookTitle([{ title }])
    expect(result).toBe(`${'x'.repeat(79)}…`)
    expect(result.length).toBe(80)
  })

  it('leaves a title at exactly the length cap untouched', () => {
    const title = 'x'.repeat(80)
    expect(defaultNotebookTitle([{ title }])).toBe(title)
  })
})
