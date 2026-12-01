'use client'

import { useEffect, useRef, useState } from 'react'
import type { Region } from '@/lib/article/types'
import type { Selection1 } from './ArticleBody'

export type ShotRegion = { id: string; number: number; source: 'human' | 'ai'; region: Region }
type Meta = { height: number; width: number; tiles: string[]; blocks?: { text: string; x: number; y: number; w: number; h: number }[] }
/** 文字の指摘（AI）。スクショ上では、引用文を含む文字ブロックを枠にして見せる */
export type ShotText = { id: string; number: number; source: 'human' | 'ai'; quote: string }
const norm = (t: string) => t.replace(/\s+/g, '')

/** 記事のスクショ（縦に分割した画像）を並べ、四角形の指摘を重ねて表示する。読み込めないときは onError。 */
export default function ScreenshotBody(p: {
  reviewId: string
  regions: ShotRegion[]
  texts?: ShotText[]
  selectMode?: boolean
  onSelect?: (s: Selection1) => void
  selectedId?: string | null
  flashId?: string | null
  onError?: (reason: string) => void
}) {
  const [meta, setMeta] = useState<Meta | null>(null)
  const [band, setBand] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const { onError } = p

  useEffect(() => {
    let live = true
    fetch(`/api/article-check/reviews/${p.reviewId}/tiles`)
      .then(async r => { const j = await r.json().catch(() => null); if (!r.ok) throw new Error(j?.error ?? `HTTP ${r.status}`); return j })
      .then((m: Meta) => { if (live) setMeta(m) })
      .catch((e: Error) => { if (live) onError?.(e.message) })
    return () => { live = false }
  }, [p.reviewId, onError])

  const point = (e: React.MouseEvent) => {
    const r = ref.current!.getBoundingClientRect()
    return { x: Math.min(Math.max((e.clientX - r.left) / r.width, 0), 1), y: Math.min(Math.max((e.clientY - r.top) / r.height, 0), 1) }
  }
  const start = useRef<{ x: number; y: number } | null>(null)

  if (!meta) return <div className="py-24 text-center text-sm text-[#5B6270]">記事のスクリーンショットを読み込み中...（初回は30秒ほどかかります）</div>

  const found: ShotRegion[] = (p.texts ?? []).flatMap(t => {
    const q = norm(t.quote.split('\n').find(l => l.trim()) ?? '')
    if (!q || !meta.blocks) return []
    const hit = meta.blocks.filter(b => norm(b.text).includes(q)).sort((a, b) => a.w * a.h - b.w * b.h)[0]
    return hit ? [{ id: t.id, number: t.number, source: t.source, region: { paragraphId: '', x: hit.x / meta.width, w: hit.w / meta.width, dy: hit.y, h: hit.h, shot: true as const } }] : []
  })

  return (
    <div
      ref={ref}
      data-testid="article-body"
      className={`shot-view relative select-none ${p.selectMode ? 'cursor-crosshair' : ''}`}
      onMouseDown={e => { if (!p.selectMode || e.button !== 0) return; e.preventDefault(); const q = point(e); start.current = q; setBand({ x1: q.x, y1: q.y, x2: q.x, y2: q.y }) }}
      onMouseMove={e => { if (!start.current) return; const q = point(e); setBand({ x1: start.current.x, y1: start.current.y, x2: q.x, y2: q.y }) }}
      onMouseUp={e => {
        const s = start.current; start.current = null; setBand(null)
        if (!s) return
        const q = point(e)
        const w = ref.current!.getBoundingClientRect().width
        const x = Math.min(s.x, q.x), wd = Math.abs(q.x - s.x), y = Math.min(s.y, q.y), ht = Math.abs(q.y - s.y)
        if (wd * w < 8 || ht * meta.height * (w / meta.width) < 8) return // クリックだけでは作らない
        p.onSelect?.({ segments: [], quote: '（範囲指定）', region: { paragraphId: '', x, w: wd, dy: y * meta.height, h: ht * meta.height, shot: true } })
      }}
    >
      {meta.tiles.map((src, i) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={src} src={src} alt={`記事 ${i + 1}`} draggable={false} className="block w-full h-auto" />
      ))}
      {[...p.regions, ...found].map(r => (
        <div key={r.id} data-ignore="1" data-cid={r.id}
          className={`rgn${p.selectedId === r.id ? ' sel' : ''}${p.flashId === r.id ? ' flash' : ''}`}
          style={{ left: `${r.region.x * 100}%`, width: `${r.region.w * 100}%`, top: `${(r.region.dy / meta.height) * 100}%`, height: `${(r.region.h / meta.height) * 100}%` }}>
          <span className="rgnb">{r.number}</span>
        </div>
      ))}
      {band && <div className="rband" style={{ left: `${Math.min(band.x1, band.x2) * 100}%`, top: `${Math.min(band.y1, band.y2) * 100}%`, width: `${Math.abs(band.x2 - band.x1) * 100}%`, height: `${Math.abs(band.y2 - band.y1) * 100}%` }} />}
    </div>
  )
}
