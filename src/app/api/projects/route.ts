import { NextRequest, NextResponse, after } from 'next/server'
import { supabase } from '@/lib/supabase'
import { captureArticle } from '@/lib/article-capture'

export const maxDuration = 60

export async function POST(request: NextRequest) {
  const { video_url, media_type } = await request.json()

  if (!video_url) {
    return NextResponse.json({ error: 'video_url is required' }, { status: 400 })
  }

  const projectId = crypto.randomUUID()

  const { error } = await supabase
    .from('projects')
    .insert({ id: projectId, video_url, media_type: media_type ?? 'video' })

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // 記事の場合、分割撮影をバックグラウンドで開始（失敗しても閲覧時に再試行/フォールバックされる）
  if (media_type === 'article') {
    after(async () => { try { await captureArticle(projectId, video_url) } catch (e) { console.error('prefetch failed', e) } })
  }

  return NextResponse.json({ projectId }, { status: 201 })
}
