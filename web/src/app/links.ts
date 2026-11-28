// Paths of the screens that other screens and the conversation link to.

/** The material a source anchor points to: `db/praktika-4#zadanie` → `/materials/db/praktika-4#zadanie`. */
export function sourceHref(anchor: string): string {
  const [path, section] = anchor.split('#')
  return `/materials/${path}${section ? `#${section}` : ''}`
}

export const draftHref = (id: string) => `/drafts/${encodeURIComponent(id)}`
