import { NextRequest, NextResponse, after } from 'next/server'
import { executeRun, startRun } from '@/lib/article/service'
import { getDeps } from '@/lib/article/runtime'
import { fail, userOf, type Ctx } from '@/lib/article/api-util'

export const maxDuration = 120

/** AI判定を開始する。進行は GET /runs/[rid] をポーリングして読む。 */
export async function POST(req: NextRequest, { params }: Ctx<{ id: string }>) {
  if (!(await userOf(req))) return NextResponse.json({ error: 'ログインが必要です' }, { status: 401 })
  try {
    const { id } = await params
    const d = getDeps()
    if (!(await d.store.getReview(id))) return NextResponse.json({ error: 'レビューが見つかりません' }, { status: 404 })
    const before = await d.store.getLatestRun(id)
    const run = await startRun(d, id)
    if (!before || before.id !== run.id) after(async () => { await executeRun(d, run.id) })
    return NextResponse.json({ run }, { status: 202 })
  } catch (e) { return fail(e) }
}
