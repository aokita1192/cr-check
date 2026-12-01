import { NextRequest, NextResponse } from 'next/server'
import { getDeps } from '@/lib/article/runtime'
import { fail, userOf, type Ctx } from '@/lib/article/api-util'

export async function GET(req: NextRequest, { params }: Ctx<{ id: string }>) {
  if (!(await userOf(req))) return NextResponse.json({ error: 'ログインが必要です' }, { status: 401 })
  try {
    const { id } = await params
    const d = getDeps()
    const review = await d.store.getReview(id)
    if (!review) return NextResponse.json({ error: 'レビューが見つかりません' }, { status: 404 })
    const [snaps, comments, run] = await Promise.all([d.store.getSnapshots(id), d.store.listComments(id), d.store.getLatestRun(id)])
    return NextResponse.json({ review, first: snaps.first, latestRefetch: snaps.latestRefetch, comments, run })
  } catch (e) { return fail(e) }
}
