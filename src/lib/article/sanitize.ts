import sanitizeHtml from 'sanitize-html'
import { parseDocument } from 'htmlparser2'
import { getElementsByTagName, textContent } from 'domutils'
import render from 'dom-serializer'
import type { Element, ChildNode } from 'domhandler'
import type { Paragraph } from './types'

const BLOCKS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'td', 'th', 'figcaption', 'dt', 'dd', 'blockquote', 'div'])
// これらを含む要素は「葉」ではない
const BLOCK_SEL = [...BLOCKS]

/** スクリプト・外部送信（form/iframe/イベント属性/外部リンクの自動読込）を除いたHTMLにする。 */
export function sanitizeArticleHtml(html: string, baseUrl?: string): string {
  return sanitizeHtml(html, {
    allowedTags: [
      'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'br', 'hr', 'ul', 'ol', 'li', 'blockquote', 'div', 'span', 'section', 'article',
      'header', 'footer', 'main', 'figure', 'figcaption', 'strong', 'b', 'em', 'i', 'u', 's', 'mark', 'small', 'sub', 'sup',
      'a', 'img', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'dl', 'dt', 'dd',
    ],
    allowedAttributes: {
      a: ['href'],
      img: ['src', 'alt', 'width', 'height'],
      '*': ['class'],
    },
    allowedSchemes: ['http', 'https'],
    allowedSchemesByTag: { img: ['http', 'https', 'data'] },
    allowProtocolRelative: false,
    transformTags: {
      a: (tagName, attribs) => ({
        tagName,
        attribs: { ...(attribs.href ? { href: absolutize(attribs.href, baseUrl) } : {}), target: '_blank', rel: 'noopener noreferrer nofollow' },
      }),
      img: (tagName, attribs) => ({
        tagName,
        attribs: { ...attribs, ...(attribs.src ? { src: absolutize(attribs.src, baseUrl) } : {}), referrerpolicy: 'no-referrer', loading: 'lazy' },
      }),
    },
    nonTextTags: ['script', 'style', 'textarea', 'noscript', 'iframe', 'object', 'embed', 'form'],
  })
}

function absolutize(u: string, base?: string): string {
  try { return base ? new URL(u, base).toString() : u } catch { return '' }
}

function isLeafBlock(el: Element): boolean {
  if (!BLOCKS.has(el.name)) return false
  return !BLOCK_SEL.some(t => getElementsByTagName(t, el.children, true).length > 0)
}

/** 無害化済みHTMLの「葉のブロック」に data-pid を付け、段落テキストを取り出す。 */
export function paragraphize(cleanHtml: string): { html: string; paragraphs: Paragraph[] } {
  const doc = parseDocument(cleanHtml)
  const all = BLOCK_SEL.flatMap(t => getElementsByTagName(t, doc.children, true))
  const leaves = all.filter(isLeafBlock)
  // 文書順に並べ替え
  const order = new Map<Element, number>()
  let n = 0
  const walk = (nodes: ChildNode[]) => { for (const x of nodes) { if (x.type === 'tag') { const el = x as Element; order.set(el, n++); walk(el.children) } } }
  walk(doc.children)
  leaves.sort((a, b) => (order.get(a)! - order.get(b)!))
  const paragraphs: Paragraph[] = []
  for (const el of leaves) {
    const text = textContent(el)
    if (!text.trim()) continue
    const id = `p${paragraphs.length}`
    el.attribs['data-pid'] = id
    paragraphs.push({ id, text })
  }
  return { html: render(doc, { encodeEntities: 'utf8' }), paragraphs }
}

export function htmlToSnapshotParts(rawHtml: string, baseUrl?: string) {
  return paragraphize(sanitizeArticleHtml(rawHtml, baseUrl))
}
