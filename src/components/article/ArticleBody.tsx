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

/** 四角形で囲んだ範囲。かかった段落（文章にかからなければ最も近い段落）と、四角形の位置を持つ。 */
export type Selection1 = {
  segments: { paragraphId: string; start: number; end: number; text: string }[]
  quote: string
  region: { paragraphId: string; x: number; w: number; dy: number; h: number; shot?: true }
}

/** 記事の上に残す四角形（人のコメント） */
export type RegionMark = { id: string; number: number; source: 'human' | 'ai'; region: Selection1['region'] }

type Props = {
  html: string
  marks: Mark[]
  /** 四角形の指摘 */
  regions?: RegionMark[]
  /** 範囲選択モード（ドラッグで四角形を描く） */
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

/** 文字の範囲選択は使わなくなったが、オフセット計算の補助として残す */
export function offsetIn(para: Element, node: Node, off: number): number {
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

    // 四角形の指摘：基準の段落の子として置く（画像の読み込みなどで縦にずれても、段落についていく）
    const rootRect = root.getBoundingClientRect()
    for (const r of p.regions ?? []) {
      const el = para(r.region.paragraphId)
      if (!el) continue
      el.style.position = 'relative'
      const pr = el.getBoundingClientRect()
      const box = document.createElement('div')
      box.dataset.ignore = '1'
      box.dataset.cid = r.id
      box.className = `rgn${p.selectedId === r.id ? ' sel' : ''}${p.flashId === r.id ? ' flash' : ''}`
      box.style.left = `${r.region.x * rootRect.width - (pr.left - rootRect.left)}px`
      box.style.top = `${r.region.dy}px`
      box.style.width = `${r.region.w * rootRect.width}px`
      box.style.height = `${r.region.h}px`
      const b = document.createElement('span')
      b.className = 'rgnb'
      b.dataset.ignore = '1'
      b.textContent = String(r.number)
      box.appendChild(b)
      el.appendChild(box)
    }
  }, [p.html, p.marks, p.regions, p.badges, p.diff, p.selectedId, p.flashId, p.highlight, p.highlightParagraphId])

  // 範囲選択：ドラッグで四角形を描く
  useEffect(() => {
    const root = ref.current
    if (!root || !p.selectMode) return
    let start: { x: number; y: number } | null = null
    let band: HTMLDivElement | null = null
    const place = (x: number, y: number) => {
      if (!start || !band) return
      const rr = root.getBoundingClientRect()
      band.style.left = `${Math.min(start.x, x) - rr.left}px`
      band.style.top = `${Math.min(start.y, y) - rr.top}px`
      band.style.width = `${Math.abs(x - start.x)}px`
      band.style.height = `${Math.abs(y - start.y)}px`
    }
    const onDown = (e: MouseEvent) => {
      if (e.button !== 0) return
      e.preventDefault() // 文字の選択を始めない
      start = { x: e.clientX, y: e.clientY }
      band = document.createElement('div')
      band.className = 'rband'
      band.dataset.ignore = '1'
      root.appendChild(band)
      place(e.clientX, e.clientY)
    }
    const onMove = (e: MouseEvent) => place(e.clientX, e.clientY)
    const onUp = (e: MouseEvent) => {
      if (!start || !band) return
      const x1 = Math.min(start.x, e.clientX), x2 = Math.max(start.x, e.clientX)
      const y1 = Math.min(start.y, e.clientY), y2 = Math.max(start.y, e.clientY)
      band.remove(); band = null; start = null
      if (x2 - x1 < 8 || y2 - y1 < 8) return // クリックだけでは作らない
      const rr = root.getBoundingClientRect()
      const paras = [...root.querySelectorAll<HTMLElement>('[data-pid]')]
      const hit = paras.filter(el => {
        const r = el.getBoundingClientRect()
        return r.right > x1 && r.left < x2 && r.bottom > y1 && r.top < y2
      })
      // 文章にかからない（画像など）ときは、四角形の中心にいちばん近い段落を基準にする
      let base: HTMLElement | undefined = hit[0]
      let use = hit
      if (!base) {
        const cy = (y1 + y2) / 2
        base = paras.reduce<HTMLElement | undefined>((best, el) => {
          const r = el.getBoundingClientRect()
          const d = cy < r.top ? r.top - cy : cy > r.bottom ? cy - r.bottom : 0
          const bd = best ? (() => { const br = best.getBoundingClientRect(); return cy < br.top ? br.top - cy : cy > br.bottom ? cy - br.bottom : 0 })() : Infinity
          return d < bd ? el : best
        }, undefined)
        use = base ? [base] : []
      }
      if (!base) return
      const segments = use.map(el => { const t = paragraphText(el); return { paragraphId: el.dataset.pid!, start: 0, end: t.length, text: t } }).filter(sg => sg.end > 0)
      if (!segments.length) return
      const br = base.getBoundingClientRect()
      p.onSelect?.({
        segments,
        quote: hit.length ? segments.map(sg => sg.text.trim()).join('\n') : '（範囲指定）',
        region: { paragraphId: base.dataset.pid!, x: (x1 - rr.left) / rr.width, w: (x2 - x1) / rr.width, dy: y1 - br.top, h: y2 - y1 },
      })
    }
    root.addEventListener('mousedown', onDown)
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
    return () => {
      root.removeEventListener('mousedown', onDown)
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
      root.querySelectorAll('.rband').forEach(x => x.remove())
    }
  }, [p.selectMode, p.onSelect])

  return (
    <div
      ref={ref}
      data-testid="article-body"
      className={`article-view${p.compact ? ' compact' : ''}${p.selectMode ? ' select-mode' : ''}${p.badges === 'gutter' || p.badges === 'both' ? ' pad-gutter' : ''} ${p.className ?? ''}`}
    />
  )
}
