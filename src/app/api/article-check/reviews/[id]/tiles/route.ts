import { NextRequest, NextResponse } from 'next/server'
import { getDeps } from '@/lib/article/runtime'
import { fail, type Ctx } from '@/lib/article/api-util'
import { captureArticle, getArticleMeta, getArticleTile, articleTileUrl } from '@/lib/article-capture'

export const maxDuration = 60

// GET           → { tiles: string[], height, width }（未保存なら撮影して保存）
// GET ?tile=N   → タイル画像
export async function GET(req: NextRequest, { params }: Ctx<{ id: string }>) {
  // 共有URL（レビューIDを知っている人）はログインなしで閲覧できる
  try {
    const { id } = await params
    const review = await getDeps().store.getReview(id)
    if (!review) return NextResponse.json({ error: 'レビューが見つかりません' }, { status: 404 })
    const tile = req.nextUrl.searchParams.get('tile')
    if (tile !== null) {
      const i = Number(tile)
      if (!Number.isInteger(i) || i < 0 || i > 99) return NextResponse.json({ error: 'invalid tile' }, { status: 400 })
      const buf = await getArticleTile(id, i)
      if (!buf) return NextResponse.json({ error: 'not found' }, { status: 404 })
      return new NextResponse(new Uint8Array(buf), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400, s-maxage=86400, immutable' } })
    }
    let meta = await getArticleMeta(id)
    if (!meta) {
      try { meta = await captureArticle(id, review.url) }
      catch (e) {
        console.error('[article-check] screenshot failed', e)
        const msg = e instanceof Error ? e.message : String(e)
        return NextResponse.json({ error: `スクリーンショットを取得できませんでした（${msg.slice(0, 120)}）` }, { status: 502 })
      }
    }
    const m = meta
    return NextResponse.json({
      height: meta.height, width: meta.width, blocks: meta.blocks ?? [],
      tiles: Array.from({ length: m.tileCount }, (_, i) => articleTileUrl(id, i, m, `/api/article-check/reviews/${id}/tiles?tile=${i}`)),
    }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) { return fail(e) }
}
