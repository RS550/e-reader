/**
 * A small EPUB reader: an EPUB is a zip of web pages plus an index saying what order they go in.
 * Book content is untrusted, so scripts are stripped here and the view also shows it in a frame that cannot run any.
 */
import { unzipSync } from 'fflate'
import type { NewSection } from '@shared/types'

const MAX_UNPACKED_BYTES = 600 * 1024 * 1024

export interface EpubBook {
  /** Zip paths of the sections, in reading order */
  chapters: string[]
  /** The book's own table of contents; printedPage is the 1-based section number */
  contents: NewSection[]
  /** A complete, self-contained HTML page for section `index` (0-based) */
  render(index: number): string
}

const MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2'
}

const NAMESPACES: Record<string, string> = {
  m: 'http://www.w3.org/1998/Math/MathML',
  mml: 'http://www.w3.org/1998/Math/MathML',
  math: 'http://www.w3.org/1998/Math/MathML',
  svg: 'http://www.w3.org/2000/svg'
}

/** Some books write maths as <m:math>. The page only understands <math>, so the prefixes are taken off. */
function unprefix(root: Element): void {
  // innermost first, so each element is rebuilt after its children
  for (const el of Array.from(root.querySelectorAll('*')).reverse()) {
    const [first, second] = el.localName.split(':')
    const prefix = second ? first : el.prefix
    if (!prefix) continue
    const namespace = NAMESPACES[prefix.toLowerCase()] ?? el.namespaceURI
    const plain = el.ownerDocument.createElementNS(namespace, second ?? el.localName)
    for (const a of Array.from(el.attributes)) {
      if (!a.name.startsWith('xmlns')) plain.setAttributeNS(a.namespaceURI, a.name, a.value)
    }
    plain.append(...Array.from(el.childNodes))
    el.replaceWith(plain)
  }
}

/** Resolves a link written inside `base` to a zip path and an optional #anchor */
function resolve(base: string, href: string): { path: string; anchor: string } {
  const url = new URL(href, new URL(base.split('/').map(encodeURIComponent).join('/'), 'http://book/'))
  const safe = (s: string): string => {
    try {
      return decodeURIComponent(s)
    } catch {
      return s
    }
  }
  return { path: safe(url.pathname.slice(1)), anchor: safe(url.hash.slice(1)) }
}

const isExternal = (href: string): boolean => /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//')

const byTag = (root: Document | Element, name: string): Element[] => Array.from(root.getElementsByTagNameNS('*', name))
const children = (el: Element, name: string): Element[] => Array.from(el.children).filter((c) => c.localName === name)
const clean = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim()

export function openEpub(data: Uint8Array): EpubBook {
  let total = 0
  const files = unzipSync(data, {
    filter: (f) => {
      total += f.originalSize
      if (total > MAX_UNPACKED_BYTES) throw new Error('This EPUB is too large to open.')
      return true
    }
  })
  const decoder = new TextDecoder()
  const text = (path: string): string => {
    const f = files[path]
    return f ? decoder.decode(f) : ''
  }
  const xml = (path: string): Document => new DOMParser().parseFromString(text(path), 'application/xml')
  const page = (path: string): Document => {
    const strict = new DOMParser().parseFromString(text(path), 'application/xhtml+xml')
    if (strict.getElementsByTagName('parsererror').length === 0) return strict
    return new DOMParser().parseFromString(text(path), 'text/html') // forgive sloppy books
  }

  if (files['META-INF/encryption.xml'] && /xmlenc#aes|adept/i.test(text('META-INF/encryption.xml'))) {
    throw new Error('This EPUB is copy-protected (DRM), so it cannot be opened.')
  }
  const opfPath = byTag(xml('META-INF/container.xml'), 'rootfile')[0]?.getAttribute('full-path')
  if (!opfPath || !files[opfPath]) throw new Error('This EPUB is damaged: its index is missing.')
  const opf = xml(opfPath)

  const manifest = new Map(
    byTag(opf, 'item').map((i) => [
      i.getAttribute('id') ?? '',
      {
        path: resolve(opfPath, i.getAttribute('href') ?? '').path,
        type: i.getAttribute('media-type') ?? '',
        properties: (i.getAttribute('properties') ?? '').split(/\s+/)
      }
    ])
  )
  const spine = byTag(opf, 'spine')[0]
  const chapters = byTag(opf, 'itemref')
    .map((r) => manifest.get(r.getAttribute('idref') ?? '')?.path)
    .filter((p): p is string => !!p && !!files[p])
  if (chapters.length === 0) throw new Error('This EPUB has no readable pages.')

  // ---- table of contents ----
  const contents: NewSection[] = []
  function addEntry(base: string, href: string | null | undefined, title: string, groups: string[]): void {
    if (!href || !title || isExternal(href)) return
    const { path, anchor } = resolve(base, href)
    const index = chapters.indexOf(path)
    if (index < 0) return
    contents.push({
      title: title.slice(0, 300),
      groupName: groups.join(' › ').slice(0, 1000),
      printedPage: index + 1,
      anchor: anchor.slice(0, 300)
    })
  }

  const navPath = [...manifest.values()].find((m) => m.properties.includes('nav'))?.path
  if (navPath && files[navPath]) {
    const navs = byTag(page(navPath), 'nav')
    const toc = navs.find((n) => n.getAttributeNS('http://www.idpf.org/2007/ops', 'type') === 'toc' || n.getAttribute('epub:type') === 'toc') ?? navs[0]
    const walk = (list: Element, groups: string[]): void => {
      for (const li of children(list, 'li')) {
        const label = children(li, 'a')[0] ?? children(li, 'span')[0]
        const title = clean(label?.textContent)
        if (label?.localName === 'a') addEntry(navPath, label.getAttribute('href'), title, groups)
        for (const sub of children(li, 'ol')) walk(sub, title ? [...groups, title] : groups)
      }
    }
    if (toc) for (const list of children(toc, 'ol')) walk(list, [])
  }
  if (contents.length === 0) {
    // EPUB 2 keeps the contents in an NCX file instead
    const ncxPath = manifest.get(spine?.getAttribute('toc') ?? '')?.path
    if (ncxPath && files[ncxPath]) {
      const walk = (parent: Element, groups: string[]): void => {
        for (const point of children(parent, 'navPoint')) {
          const label = children(point, 'navLabel')[0]
          const title = clean(label?.textContent)
          addEntry(ncxPath, children(point, 'content')[0]?.getAttribute('src'), title, groups)
          walk(point, title ? [...groups, title] : groups)
        }
      }
      const map = byTag(xml(ncxPath), 'navMap')[0]
      if (map) walk(map, [])
    }
  }

  // ---- showing a section ----
  const dataUrl = (path: string): string => {
    const bytes = files[path]
    const type = MIME[path.split('.').pop()?.toLowerCase() ?? '']
    if (!bytes || !type) return ''
    let binary = ''
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return `data:${type};base64,${btoa(binary)}`
  }

  /** Inlines the files a stylesheet refers to, since the page is shown without a folder around it */
  function css(source: string, base: string, depth = 0): string {
    return source
      .replace(/@import\s+(?:url\()?\s*['"]?([^'")\s;]+)['"]?\s*\)?[^;]*;/gi, (_m, href: string) => {
        if (depth > 3 || isExternal(href)) return ''
        const { path } = resolve(base, href)
        return css(text(path), path, depth + 1)
      })
      .replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (m, _q, href: string) =>
        href.startsWith('data:') || href.startsWith('#') ? m : `url("${isExternal(href) ? '' : dataUrl(resolve(base, href).path)}")`
      )
      .replace(/<\//g, '<\\/') // cannot close the style element early
  }

  function render(index: number): string {
    const path = chapters[index]
    const doc = page(path)

    const styles: string[] = []
    for (const el of byTag(doc, 'link').concat(byTag(doc, 'style'))) {
      if (el.localName === 'style') styles.push(css(el.textContent ?? '', path))
      else if (/stylesheet/i.test(el.getAttribute('rel') ?? '')) {
        const target = resolve(path, el.getAttribute('href') ?? '').path
        styles.push(css(text(target), target))
      }
    }

    const body = byTag(doc, 'body')[0]
    const out = document.implementation.createHTMLDocument('')
    if (body) {
      for (const node of Array.from(body.childNodes)) out.body.appendChild(out.importNode(node, true))
      for (const name of ['class', 'id', 'dir', 'lang']) {
        const v = body.getAttribute(name)
        if (v) out.body.setAttribute(name, v)
      }
    }

    unprefix(out.body)

    out.body
      .querySelectorAll('script,style,link,meta,base,iframe,frame,object,embed,form,input,button,textarea,select,audio,video,source,noscript')
      .forEach((el) => el.remove())

    for (const el of Array.from(out.body.querySelectorAll('*'))) {
      for (const attr of Array.from(el.attributes)) {
        const name = attr.localName.toLowerCase()
        if (name.startsWith('on') || name === 'srcset' || name === 'srcdoc') el.removeAttributeNode(attr)
        else if (name === 'style') attr.value = css(attr.value, path)
        else if (name === 'src' || (name === 'href' && el.localName === 'image')) {
          attr.value = isExternal(attr.value) ? '' : dataUrl(resolve(path, attr.value).path)
        } else if (name === 'href' && el.localName === 'a') {
          if (!isExternal(attr.value)) {
            const target = resolve(path, attr.value)
            const at = chapters.indexOf(target.path)
            if (at >= 0) {
              el.setAttribute('data-section', String(at + 1))
              el.setAttribute('data-anchor', target.anchor)
              attr.value = '#'
              continue
            }
          }
          el.removeAttributeNode(attr) // the app is offline: web links stay plain text
        }
      }
    }

    const policy = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:"
    return [
      '<!doctype html><html><head><meta charset="utf-8">',
      `<meta http-equiv="Content-Security-Policy" content="${policy}">`,
      ...styles.map((s) => `<style>${s}</style>`),
      '</head>',
      out.body.outerHTML,
      '</html>'
    ].join('')
  }

  return { chapters, contents, render }
}
