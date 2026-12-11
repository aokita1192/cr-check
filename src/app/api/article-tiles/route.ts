import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { captureArticle, getArticleMeta, getArticleTile, articleTileUrl, type ArticleMeta } from '@/lib/article-capture'

export const maxDuration = 60

const UUID = /^[0-9a-f-]{36}$/i
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

// GET ?project=ID          → { tiles: string[], height, source }（未保存なら撮影して保存）
// GET ?project=ID&tile=N   → タイル画像
export async function GET(request: NextRequest) {
  const projectId = request.nextUrl.searchParams.get('project') ?? ''
  if (!UUID.test(projectId)) return NextResponse.json({ error: 'invalid project' }, { status: 400 })

  const tileParam = request.nextUrl.searchParams.get('tile')
  if (tileParam !== null) {
    const i = Number(tileParam)
    if (!Number.isInteger(i) || i < 0 || i > 99) return NextResponse.json({ error: 'invalid tile' }, { status: 400 })
    const buf = await getArticleTile(projectId, i)
    if (!buf) return NextResponse.json({ error: 'not found' }, { status: 404 })
    return new NextResponse(new Uint8Array(buf), {
      headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400, s-maxage=86400, immutable' },
    })
  }

  const { data: project } = await supabase
    .from('projects').select('video_url, media_type').eq('id', projectId).single()
  if (!project || project.media_type !== 'article') return NextResponse.json({ error: 'not found' }, { status: 404 })

  const respond = (meta: ArticleMeta) => NextResponse.json({
    source: 'worker',
    height: meta.height,
    tiles: Array.from({ length: meta.tileCount }, (_, i) => articleTileUrl(projectId, i, meta, `/api/article-tiles?project=${projectId}&tile=${i}`)),
  }, { headers: { 'Cache-Control': 'no-store' } })

  const cached = await getArticleMeta(projectId)
  if (cached) return respond(cached)

  try {
    const meta = await captureArticle(projectId, project.video_url)
    return respond(meta)
  } catch (e) {
    console.error('article capture failed', e)
    // 作成時のバックグラウンド撮影が進行中の可能性があるため、少し待って保存を確認する
    for (let n = 0; n < 8; n++) {
      await sleep(3000)
      const m = await getArticleMeta(projectId)
      if (m) return respond(m)
    }
    // フォールバック: thum.io の1枚撮り（約16000pxで切れる）。キャッシュしない
    return NextResponse.json({
      source: 'fallback',
      height: null,
      tiles: [`/api/screenshot?url=${encodeURIComponent(project.video_url)}`],
    }, { headers: { 'Cache-Control': 'no-store' } })
  }
}
