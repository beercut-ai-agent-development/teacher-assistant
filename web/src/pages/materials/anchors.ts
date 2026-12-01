// Section anchors of a course document, named as the backend names them
// (`app/sources/materials.py::_split_sections` and `app/sources/text.py::slugify`): the document is
// split at `##`/`###` headings outside fenced code; text before the first heading is `intro`;
// a heading's slug is its transliterated title; repeats get `-2`, `-3`. A citation `[n]` in a reply
// points to `course/slug#section`. After a save the server's own list (`PUT` returns it) is shown.

const TRANSLIT: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y',
  к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f',
  х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
}

export function slugify(text: string): string {
  const transliterated = [...text.toLowerCase()].map(ch => TRANSLIT[ch] ?? ch).join('')
  return transliterated.replace(/[^0-9a-z]+/g, '-').replace(/^-+|-+$/g, '')
}

const HEADING = /^#{2,3}\s+(.*\S)\s*$/
const TITLE = /^#\s+/
const FENCE = /^\s*(```|~~~)/

export interface SectionAnchor {
  anchor: string
  /** The heading of the section; null for the text before the first heading. */
  title: string | null
}

export function sectionAnchors(courseId: string, slug: string, markdown: string): SectionAnchor[] {
  const intro: string[] = []
  const sections: { title: string; lines: string[] }[] = []
  let inFence = false
  let seenTitle = false
  for (const line of markdown.split(/\r\n|\r|\n/)) {
    if (FENCE.test(line)) {
      inFence = !inFence
    } else if (!inFence) {
      if (!seenTitle && TITLE.test(line)) {
        seenTitle = true
        continue
      }
      const heading = HEADING.exec(line)
      if (heading) {
        sections.push({ title: heading[1], lines: [] })
        continue
      }
    }
    ;(sections.length ? sections[sections.length - 1].lines : intro).push(line)
  }

  const used = new Set<string>()
  const unique = (base: string) => {
    let candidate = base
    let n = 2
    while (used.has(candidate)) candidate = `${base}-${n++}`
    used.add(candidate)
    return candidate
  }

  const result: SectionAnchor[] = []
  if (intro.join('\n').trim()) result.push({ anchor: `${courseId}/${slug}#${unique('intro')}`, title: null })
  for (const section of sections) {
    result.push({ anchor: `${courseId}/${slug}#${unique(slugify(section.title) || 'section')}`, title: section.title })
  }
  return result
}

/** The section part of the URL hash, or null; a malformed escape is treated as no section. */
export function sectionFromHash(hash: string): string | null {
  if (!hash || hash === '#') return null
  try {
    return decodeURIComponent(hash.slice(1))
  } catch {
    return null
  }
}
