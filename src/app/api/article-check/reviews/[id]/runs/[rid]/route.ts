import { NextRequest, NextResponse } from 'next/server'
import { getDeps } from '@/lib/article/runtime'
import { fail, userOf, type Ctx } from '@/lib/article/api-util'

export async function GET(req: NextRequest, { params }: Ctx<{ id: string; rid: string }>) {
  if (!(await userOf(req))) return NextResponse.json({ error: 'ログインが必要です' }, { status: 401 })
  try {
    const { id, rid } = await params
    const run = await getDeps().store.getRun(rid)
    if (!run || run.reviewId !== id) return NextResponse.json({ error: '見つかりません' }, { status: 404 })
    return NextResponse.json({ run })
  } catch (e) { return fail(e) }
}
