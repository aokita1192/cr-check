import { NextRequest, NextResponse } from 'next/server'
import { cancelRun } from '@/lib/article/service'
import { getDeps } from '@/lib/article/runtime'
import { fail, userOf, type Ctx } from '@/lib/article/api-util'

export async function POST(req: NextRequest, { params }: Ctx<{ id: string; rid: string }>) {
  if (!(await userOf(req))) return NextResponse.json({ error: 'ログインが必要です' }, { status: 401 })
  try {
    const { rid } = await params
    await cancelRun(getDeps(), rid)
    return NextResponse.json({ ok: true })
  } catch (e) { return fail(e) }
}
