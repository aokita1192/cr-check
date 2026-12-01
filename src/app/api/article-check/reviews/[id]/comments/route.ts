import { NextRequest, NextResponse } from 'next/server'
import { addHumanComment } from '@/lib/article/service'
import { getDeps } from '@/lib/article/runtime'
import { fail, userOf, type Ctx } from '@/lib/article/api-util'

export async function POST(req: NextRequest, { params }: Ctx<{ id: string }>) {
  const user = await userOf(req)
  if (!user) return NextResponse.json({ error: 'ログインが必要です' }, { status: 401 })
  try {
    const { id } = await params
    const b = await req.json()
    const c = await addHumanComment(getDeps(), {
      reviewId: id, user, text: String(b.text ?? ''),
      segments: (Array.isArray(b.segments) ? b.segments : []).map((s: Record<string, unknown>) => ({
        paragraphId: String(s.paragraphId ?? ''), start: Number(s.start), end: Number(s.end),
      })),
      region: b.region && typeof b.region === 'object'
        ? { paragraphId: String(b.region.paragraphId ?? ''), x: Number(b.region.x), w: Number(b.region.w), dy: Number(b.region.dy), h: Number(b.region.h), ...(b.region.shot ? { shot: true as const } : {}) }
        : undefined,
    })
    return NextResponse.json({ comment: c }, { status: 201 })
  } catch (e) { return fail(e) }
}
