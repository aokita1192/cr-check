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
        attribs: { ...(attribs.class ? { class: attribs.class } : {}), ...(attribs.href ? { href: absolutize(attribs.href, baseUrl) } : {}), target: '_blank', rel: 'noopener noreferrer nofollow' },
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

// 本文以外（ヘッダー・メニュー・著者情報・前後の記事・関連記事・人気記事・共有ボタン・広告など）
const CHROME_TAGS = new Set(['nav', 'aside', 'footer', 'form', 'script', 'style', 'noscript', 'iframe', 'button', 'svg', 'template'])
const CHROME_CLASS = /(related|popular|ranking|author|post-navigation|breadcrumb|drawer|sns|share|advert|banner-ad|widget|sidebar|comment|ez-toc|\btoc\b)/i

function attrClass(el: Element): string { return `${el.attribs?.class ?? ''} ${el.attribs?.id ?? ''}` }

function removeChrome(el: Element) {
  for (const child of [...el.children]) {
    if (child.type !== 'tag' && child.type !== 'script' && child.type !== 'style') continue
    const c = child as Element
    if (CHROME_TAGS.has(c.name) || c.type === 'script' || c.type === 'style' || CHROME_CLASS.test(attrClass(c))) {
      el.children.splice(el.children.indexOf(child), 1)
      continue
    }
    removeChrome(c)
  }
}

/**
 * ページ全体から記事の本文部分だけを取り出す。
 * main（無ければ body）の中の最初の article（関連記事の article は除く）を本文とみなし、
 * その中のメニュー・著者情報・前後の記事・関連記事などを除く。見つからなければ全体をそのまま使う。
 */
export function extractArticle(rawHtml: string): { html: string; css: string } {
  const doc = parseDocument(rawHtml)
  const root = getElementsByTagName('main', doc.children, true)[0] ?? getElementsByTagName('body', doc.children, true)[0]
  if (!root) return { html: rawHtml, css: '' }
  const articles = getElementsByTagName('article', root.children, true)
    .filter(a => !CHROME_CLASS.test(attrClass(a)))
  // 他の article の中にある article（関連記事など）は本文ではない
  const main = articles.find(a => {
    for (let p = a.parent; p; p = p.parent) if ((p as Element).name === 'article') return false
    return true
  })
  if (!main) return { html: rawHtml, css: '' }
  // タイトル・日付（c-contents-header など）と本文を含む article ごと使う
  const copy = parseDocument(render(main, { encodeEntities: 'utf8' }))
  const top = copy.children.find(c => c.type === 'tag') as Element | undefined
  if (!top) return { html: rawHtml, css: '' }
  // 記事に埋め込まれた <style>（宣伝ボックスなど）は、あとで安全な範囲だけ使うため先に集める
  const css = getElementsByTagName('style', top.children, true).map(el => textContent(el)).join('\n')
  removeChrome(top)
  return { html: render(top.children, { encodeEntities: 'utf8' }), css }
}

export function extractArticleHtml(rawHtml: string): string { return extractArticle(rawHtml).html }

const UNSAFE_DECL = /url\s*\(|expression\s*\(|javascript:|behavior\s*:|-moz-binding|@import|<\/?style/i
const SELECTOR_OK = /^[\w\s.>+~:\-,()"'=\[\]*]+$/

/** ルール1つを検査する。本文に存在するクラスだけを対象にしたセレクタだけ残し、`.article-view` の下に限定する。 */
function scopeRule(prelude: string, body: string, classes: Set<string>): string | null {
  const decls = body.split(';').map(d => d.trim()).filter(d => d && !UNSAFE_DECL.test(d))
  if (!decls.length) return null
  const sels = prelude.split(',').map(x => x.trim()).filter(x => {
    if (!x || !SELECTOR_OK.test(x) || /(^|[\s>+~])(html|body)\b|:root/i.test(x)) return false
    const cls = [...x.matchAll(/\.([\w-]+)/g)].map(m => m[1])
    return cls.length > 0 && cls.every(c => classes.has(c))
  })
  if (!sels.length) return null
  return `${sels.map(x => `.article-view ${x}`).join(',')}{${decls.join(';')}}`
}

function scopeBlock(css: string, classes: Set<string>): string {
  let out = ''
  let i = 0
  while (i < css.length) {
    const open = css.indexOf('{', i)
    if (open < 0) break
    let depth = 1, j = open + 1
    while (j < css.length && depth > 0) { if (css[j] === '{') depth++; else if (css[j] === '}') depth--; j++ }
    const prelude = css.slice(i, open).trim()
    const inner = css.slice(open + 1, j - 1)
    i = j
    if (prelude.startsWith('@media') || prelude.startsWith('@supports')) {
      const kept = scopeBlock(inner, classes)
      if (kept && !UNSAFE_DECL.test(prelude)) out += `${prelude}{${kept}}`
    } else if (!prelude.startsWith('@')) {
      const r = scopeRule(prelude, inner, classes)
      if (r) out += r
    }
  }
  return out
}

/**
 * 記事に埋め込まれたCSSのうち、安全な範囲だけを残す（宣伝ボックスなどの見た目のため）。
 * 本文に存在するクラスだけを対象にしたルールに限り、url() や @import など外部への通信につながるものは除く。
 */
export function scopeArticleCss(css: string, cleanHtml: string): string {
  if (!css.trim()) return ''
  const classes = new Set([...cleanHtml.matchAll(/class="([^"]*)"/g)].flatMap(m => m[1].split(/\s+/)).filter(Boolean))
  return scopeBlock(css.replace(/\/\*[\s\S]*?\*\//g, ''), classes)
}

export function htmlToSnapshotParts(rawHtml: string, baseUrl?: string) {
  const { html: body, css } = extractArticle(rawHtml)
  const clean = sanitizeArticleHtml(body, baseUrl)
  const parts = paragraphize(clean)
  const scoped = scopeArticleCss(css, clean)
  // <style> は段落の外（先頭）に置くので、段落のテキストや位置には影響しない
  return scoped ? { ...parts, html: `<style data-article-css>${scoped}</style>${parts.html}` } : parts
}
