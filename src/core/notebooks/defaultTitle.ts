const MAX_LENGTH = 80

/**
 * Default title for a notebook auto-created because nothing was selected —
 * the staged doc's own title, so "just add the page" never requires typing
 * one. Only the first doc matters; a multi-doc queue still names the
 * notebook after what's about to land in it, not a generic placeholder.
 */
export function defaultNotebookTitle(docs: readonly { title: string }[]): string {
  const title = docs[0]?.title.trim()
  if (title === undefined || title === '') return 'New notebook'
  return title.length > MAX_LENGTH ? `${title.slice(0, MAX_LENGTH - 1)}…` : title
}
