import { NextRequest, NextResponse } from 'next/server'
import { addAdopted } from '@/lib/article/service'
import { getDeps } from '@/lib/article/runtime'
import { fail, userOf, type Ctx } from '@/lib/article/api-util'

/** ポップアップの状態（採用/不採用・編集後の内容）を受け取り、採用した指摘を修正コメントに追加する。 */
export async function POST(req: NextRequest, { params }: Ctx<{ id: string; rid: string }>) {
  const user = await userOf(req)
  if (!user) return NextResponse.json({ error: 'ログインが必要です' }, { status: 401 })
  try {
    const { id, rid } = await params
    const b = await req.json()
    const edits = (Array.isArray(b.edits) ? b.edits : []).map((e: Record<string, unknown>) => ({
      key: String(e.key), decision: e.decision === 'reject' ? 'reject' as const : 'adopt' as const, editedText: String(e.editedText ?? ''),
    }))
    const r = await addAdopted(getDeps(), { reviewId: id, runId: rid, user, edits })
    return NextResponse.json({ added: r.added, run: r.run })
  } catch (e) { return fail(e) }
}
