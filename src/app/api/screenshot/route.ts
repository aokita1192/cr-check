import { NextRequest, NextResponse } from 'next/server'

// 注意: crop/N で上限を上げても、thum.io 側の描画が約16000px以降は空白になるため無効（下に空白が足されるだけ）
function thumUrl(url: string) {
  return `https://image.thum.io/get/width/1280/fullpage/noanim/${url}`
}

/** PNG の IHDR から高さを読む（PNG 以外は null） */
function pngHeight(buf: ArrayBuffer): number | null {
  if (buf.byteLength < 24) return null
  const v = new DataView(buf)
  if (v.getUint32(0) !== 0x89504e47) return null
  return v.getUint32(20)
}

export async function GET(request: NextRequest) {
  const url = request.nextUrl.searchParams.get('url')
  if (!url) return NextResponse.json({ error: 'url required' }, { status: 400 })

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 25000)

  try {
    const res = await fetch(thumUrl(url), { signal: controller.signal, cache: 'no-store' })
    clearTimeout(timer)
    if (!res.ok) return NextResponse.json({ error: 'screenshot failed' }, { status: 502, headers: { 'Cache-Control': 'no-store' } })

    const contentType = res.headers.get('content-type') ?? 'image/png'
    // 画像以外（エラーHTML/JSON等）が200で返る場合は失敗扱いにし、キャッシュさせない
    if (!contentType.startsWith('image/')) {
      return NextResponse.json({ error: 'not an image' }, { status: 502, headers: { 'Cache-Control': 'no-store' } })
    }
    const buffer = await res.arrayBuffer()
    const height = pngHeight(buffer)

    return new NextResponse(buffer, {
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=86400',
        ...(height ? { 'X-Image-Height': String(height) } : {}),
      },
    })
  } catch {
    clearTimeout(timer)
    return NextResponse.json({ error: 'screenshot timeout' }, { status: 504, headers: { 'Cache-Control': 'no-store' } })
  }
}

/** プロジェクト作成時にバックグラウンドでキャッシュを温める */
export function prefetchScreenshot(articleUrl: string) {
  fetch(thumUrl(articleUrl), { cache: 'no-store' }).catch(() => {})
}
