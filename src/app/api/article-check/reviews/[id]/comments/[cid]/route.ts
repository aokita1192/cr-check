import { NextRequest, NextResponse } from 'next/server'
import { toggleDone } from '@/lib/article/service'
import { getDeps } from '@/lib/article/runtime'
import { fail, userOf, type Ctx } from '@/lib/article/api-util'

export async function PATCH(req: NextRequest, { params }: Ctx<{ id: string; cid: string }>) {
  if (!(await userOf(req))) return NextResponse.json({ error: 'ログインが必要です' }, { status: 401 })
  try {
    const { id, cid } = await params
    return NextResponse.json({ comment: await toggleDone(getDeps(), cid, id) })
  } catch (e) { return fail(e) }
}

export async function DELETE(req: NextRequest, { params }: Ctx<{ id: string; cid: string }>) {
  if (!(await userOf(req))) return NextResponse.json({ error: 'ログインが必要です' }, { status: 401 })
  try {
    const { id, cid } = await params
    await getDeps().store.deleteComment(id, cid)
    return NextResponse.json({ ok: true })
  } catch (e) { return fail(e) }
}
