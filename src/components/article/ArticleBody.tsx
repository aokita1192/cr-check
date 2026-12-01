'use client'

import { useEffect, useLayoutEffect, useRef } from 'react'

export type Mark = {
  id: string
  number: number
  source: 'human' | 'ai'
  paragraphId: string
  start: number
  end: number
  /** 比較画面の状態ピン（右の記事）。未指定なら番号ピン */
  pin?: 'open' | 'done' | 'reopen'
  /** 複数の段落にまたがる指摘で、2つ目以降は false（番号は先頭だけに出す） */
  first?: boolean
}

/** 選んだ範囲。段落をまたぐ場合は、段落ごとの範囲を先頭から順に持つ。 */
export type Selection1 = { segments: { paragraphId: string; start: number; end: number; text: string }[]; quote: string }

type Props = {
  html: string
  marks: Mark[]
  /** 範囲選択モード */
  selectMode?: boolean
  onSelect?: (s: Selection1) => void
  selectedId?: string | null
  flashId?: string | null
  /** 'inline'=本文中に番号バッジ / 'gutter'=左の余白に番号ピン / 'both' */
  badges?: 'inline' | 'gutter' | 'both' | 'none'
  /** 修正後の差分（緑）。段落ID → 範囲 */
  diff?: Record<string, { start: number; end: number }[]>
  highlight?: boolean
  compact?: boolean
  highlightParagraphId?: string | null
  className?: string
}

const IGNORE = '[data-ignore]'

/** 段落内の「本文テキストノード」（装飾用の要素を除く）。 */
function textNodes(para: Element): Text[] {
  const out: Text[] = []
  const w = document.createTreeWalker(para, NodeFilter.SHOW_TEXT, {
    acceptNode: n => (n.parentElement?.closest(IGNORE) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  })
  for (let n = w.nextNode(); n; n = w.nextNode()) out.push(n as Text)
  return out
}

/** 段落の本文テキスト（サーバー側の段落テキストと同じになる）。 */
export function paragraphText(para: Element): string {
  return textNodes(para).map(t => t.data).join('')
}

function offsetIn(para: Element, node: Node, off: number): number {
  let acc = 0
  for (const t of textNodes(para)) {
    if (t === node) return acc + off
    acc += t.data.length
  }
  // 要素ノードが境界の場合：その手前までの文字数
  const r = document.createRange()
  r.selectNodeContents(para)
  try { r.setEnd(node, off) } catch { return acc }
  return textNodes(para).reduce((a, t) => (r.comparePoint(t, 0) <= 0 && r.comparePoint(t, t.data.length) <= 0 ? a + t.data.length : a), 0)
}

function wrapRange(para: Element, start: number, end: number, make: () => HTMLElement): HTMLElement[] {
  const made: HTMLElement[] = []
  let acc = 0
  for (const t of textNodes(para)) {
    const s = Math.max(start, acc), e = Math.min(end, acc + t.data.length)
    if (s < e) {
      const mid = t.splitText(s - acc)
      mid.splitText(e - s)
      const el = make()
      mid.parentNode!.replaceChild(el, mid)
      el.appendChild(mid)
      made.push(el)
      // splitText で後続ノードが変わるため、走査し直す
      return [...made, ...wrapRange(para, e, end, make)]
    }
    acc += t.data.length
  }
  return made
}

export default function ArticleBody(p: Props) {
  const ref = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const root = ref.current
    if (!root) return
    root.innerHTML = p.html
    const para = (id: string) => root.querySelector<HTMLElement>(`[data-pid="${CSS.escape(id)}"]`)
    const badges = p.badges ?? 'inline'

    // 差分（緑）— 先に適用（範囲は段落の元テキスト基準）
    if (p.diff) {
      for (const [pid, ranges] of Object.entries(p.diff)) {
        const el = para(pid)
        if (!el) continue
        for (const r of [...ranges].sort((a, b) => b.start - a.start))
          wrapRange(el, r.start, r.end, () => Object.assign(document.createElement('ins'), { className: 'diff' }))
      }
    }
    if (p.highlightParagraphId) para(p.highlightParagraphId)?.classList.add('para-sel')

    // 後ろの範囲から適用して、先に適用した範囲のオフセットを崩さない
    const sorted = [...p.marks].sort((a, b) => (a.paragraphId === b.paragraphId ? b.start - a.start : 0))
    const gutterCount = new Map<string, number>()
    for (const m of sorted) {
      const el = para(m.paragraphId)
      if (!el) continue
      if (p.highlight !== false) {
        const segs = wrapRange(el, m.start, m.end, () => {
          const mk = document.createElement('mark')
          mk.className = `acm acm-${m.source}${p.selectedId === m.id ? ' sel' : ''}${p.flashId === m.id ? ' flash' : ''}`
          mk.dataset.cid = m.id
          return mk
        })
        if (segs[0] && m.first !== false && (badges === 'inline' || badges === 'both')) {
          const b = document.createElement('span')
          b.className = `acb acb-${m.source}`
          b.dataset.ignore = '1'
          b.dataset.cid = m.id
          b.textContent = String(m.number)
          segs[0].prepend(b)
        }
      }
      if (m.first !== false && (badges === 'gutter' || badges === 'both')) {
        const pin = document.createElement('span')
        pin.dataset.ignore = '1'
        pin.dataset.cid = m.id
        const state = m.pin
        pin.className = `pin ${state ? `pin-${state}` : `pin-${m.source}`}${p.selectedId === m.id ? ' sel' : ''}`
        pin.textContent = state === 'done' ? '✓' : state === 'reopen' ? '!' : String(m.number)
        pin.setAttribute('aria-label', state === 'done' ? `指摘${m.number}：修正済み` : state === 'reopen' ? `指摘${m.number}：再指摘` : `指摘${m.number}`)
        gutterCount.set(m.paragraphId, (gutterCount.get(m.paragraphId) ?? 0) + 1)
        el.style.position = 'relative'
        el.prepend(pin)
      }
    }
  }, [p.html, p.marks, p.badges, p.diff, p.selectedId, p.flashId, p.highlight, p.highlightParagraphId])

  // 範囲選択
  useEffect(() => {
    const root = ref.current
    if (!root || !p.selectMode) return
    const onUp = () => {
      const sel = window.getSelection()
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) return
      const range = sel.getRangeAt(0)
      if (!root.contains(range.commonAncestorContainer)) return
      // 範囲にかかる段落を文書順にたどり、段落ごとの範囲を作る（段落をまたいでもよい）
      const segments: Selection1['segments'] = []
      for (const el of root.querySelectorAll<HTMLElement>('[data-pid]')) {
        if (!range.intersectsNode(el)) continue
        const text = paragraphText(el)
        let s = 0, e = text.length
        if (el.contains(range.startContainer)) s = offsetIn(el, range.startContainer, range.startOffset)
        if (el.contains(range.endContainer)) e = offsetIn(el, range.endContainer, range.endOffset)
        while (s < e && /\s/.test(text[s])) s++
        while (e > s && /\s/.test(text[e - 1])) e--
        if (e > s) segments.push({ paragraphId: el.dataset.pid!, start: s, end: e, text: text.slice(s, e) })
      }
      if (!segments.length) return
      sel.removeAllRanges()
      p.onSelect?.({ segments, quote: segments.map(x => x.text).join('\n') })
    }
    root.addEventListener('mouseup', onUp)
    return () => root.removeEventListener('mouseup', onUp)
  }, [p.selectMode, p.onSelect])

  return (
    <div
      ref={ref}
      data-testid="article-body"
      className={`article-view${p.compact ? ' compact' : ''}${p.selectMode ? ' select-mode' : ''}${p.badges === 'gutter' || p.badges === 'both' ? ' pad-gutter' : ''} ${p.className ?? ''}`}
    />
  )
}
