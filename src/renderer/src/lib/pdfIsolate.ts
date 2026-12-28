import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFStream } from 'pdf-lib'

const N = (name: string): PDFName => PDFName.of(name)
/** The page dictionary keys a kept page never needs, and which can hold other pages or private app data. */
const PAGE_EXTRAS = ['B', 'PieceInfo', 'Thumb', 'Metadata', 'AA']

function contentText(stream: unknown): string | null {
  if (!(stream instanceof PDFRawStream)) return null
  try {
    return new TextDecoder('latin1').decode(decodePDFRawStream(stream).decode())
  } catch {
    return null
  }
}

/** Decoded page content, or null when any part cannot be read. */
function pageContent(doc: PDFDocument, node: PDFDict): string | null {
  const contents = node.lookup(N('Contents'))
  if (!contents) return ''
  if (contents instanceof PDFStream) return contentText(contents)
  if (!(contents instanceof PDFArray)) return null
  let text = ''
  for (let i = 0; i < contents.size(); i += 1) {
    const part = contentText(doc.context.lookup(contents.get(i)))
    if (part === null) return null
    text += `${part}\n`
  }
  return text
}

/** A form without its own Resources draws with the page's, so its names are invisible to the page content. */
function formBorrowsResources(entry: unknown): boolean {
  return (
    entry instanceof PDFStream &&
    entry.dict.lookup(N('Subtype')) === N('Form') &&
    !(entry.dict.lookup(N('Resources')) instanceof PDFDict)
  )
}

/**
 * Producers often give every page one shared Resources dictionary, so copying a page would also copy
 * images and forms that only other pages draw. Returns false when that cannot be ruled out.
 */
function keepOnlyUsedResources(doc: PDFDocument, node: PDFDict, resources: PDFDict): boolean {
  const kinds = ['XObject', 'Pattern'].filter((kind) => {
    const dict = resources.lookup(N(kind))
    return dict instanceof PDFDict && dict.keys().length > 0
  })
  if (kinds.length === 0) return true
  const content = pageContent(doc, node)
  if (content === null) return false
  const used = new Set((content.match(/\/[^\s()<>[\]{}/%]+/g) ?? []).map((name) => name.slice(1)))

  const own = resources.clone(doc.context)
  let certain = true
  for (const kind of kinds) {
    const dict = resources.lookup(N(kind)) as PDFDict
    const kept = doc.context.obj({}) as PDFDict
    for (const [key, value] of dict.entries()) {
      const name = key.asString().slice(1)
      // An escaped name may be spelled differently in the content; keep it, but don't claim it is safe.
      const escaped = name.includes('#')
      if (!used.has(name) && !escaped) continue
      if (escaped && !used.has(name)) certain = false
      if (formBorrowsResources(doc.context.lookup(value))) return false
      kept.set(key, value)
    }
    own.set(N(kind), kept)
  }
  node.set(N('Resources'), own)
  return certain
}

/**
 * Prepares a freshly loaded source so copying `keptPages` (zero-based) cannot carry over anything from the
 * other pages: links, form fields and shared resources all lead from one page to another inside a PDF.
 * Returns the kept pages for which that could not be guaranteed.
 */
export function isolatePages(doc: PDFDocument, keptPages: Set<number>): Set<number> {
  const uncertain = new Set<number>()
  const pages = doc.getPages()
  if (keptPages.size >= pages.length) return uncertain

  pages.forEach((page, index) => {
    if (keptPages.has(index)) return
    const node = page.node
    for (const key of node.keys()) {
      if (key !== N('Type') && key !== N('Parent') && key !== N('MediaBox')) node.delete(key)
    }
    // An own empty dictionary stops the copy from inheriting the shared one.
    node.set(N('Resources'), doc.context.obj({}))
  })

  pages.forEach((page, index) => {
    if (!keptPages.has(index)) return
    const node = page.node
    for (const key of PAGE_EXTRAS) node.delete(N(key))
    const annots = node.Annots()
    if (annots) {
      for (let i = 0; i < annots.size(); i += 1) {
        const annot = annots.lookup(i)
        if (!(annot instanceof PDFDict)) continue
        // A widget's Parent lists the sibling fields of every page, with their values.
        if (annot.lookup(N('Subtype')) === N('Widget')) annot.delete(N('Parent'))
      }
    }
    const resources = node.Resources()
    if (resources && !keepOnlyUsedResources(doc, node, resources)) uncertain.add(index)
  })
  return uncertain
}
