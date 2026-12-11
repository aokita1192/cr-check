import { NextRequest, NextResponse } from 'next/server'
import { getR2Response } from '@/lib/s3'
import { supabase } from '@/lib/supabase'


export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
) {
  const { projectId } = await params

  const { data: project } = await supabase
    .from('projects')
    .select('video_url')
    .eq('id', projectId)
    .single()

  if (!project) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  // video_url から S3 キーを取得 ("videos/xxx.mp4")
  const url = new URL(project.video_url)
  const key = url.pathname.slice(1)

  const range = request.headers.get('range')

  try {
    const r2Response = await getR2Response(key, range)
    if (!r2Response.ok || !r2Response.body) throw new Error(`R2 GET failed: ${r2Response.status}`)

    const headers = new Headers()
    headers.set('Content-Type', r2Response.headers.get('content-type') ?? 'video/mp4')
    headers.set('Accept-Ranges', 'bytes')
    headers.set('Cache-Control', 'public, max-age=3600')
    const contentLength = r2Response.headers.get('content-length')
    if (contentLength) headers.set('Content-Length', contentLength)
    const contentRange = r2Response.headers.get('content-range')
    if (contentRange) headers.set('Content-Range', contentRange)

    const webStream = r2Response.body

    return new NextResponse(webStream, {
      status: r2Response.status,
      headers,
    })
  } catch (err) {
    console.error('R2 GetObject error:', err)
    return NextResponse.json({ error: 'Failed to retrieve video' }, { status: 500 })
  }
}
