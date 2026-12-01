import { NextRequest, NextResponse } from 'next/server'
import { checkArticleUrl } from '@/lib/article/domains'
import { createReview } from '@/lib/article/service'
import { getDeps } from '@/lib/article/runtime'
import { fail, userOf } from '@/lib/article/api-util'
import type { RegulationKind } from '@/lib/article/types'

export const maxDuration = 60

export async function POST(req: NextRequest) {
  const user = await userOf(req)
  if (!user) return NextResponse.json({ error: 'ログインが必要です' }, { status: 401 })
  try {
    const { url, regulation } = await req.json()
    if (regulation !== 'moving' && regulation !== 'car') return NextResponse.json({ error: 'レギュレーションを選んでください' }, { status: 400 })
    const chk = checkArticleUrl(String(url ?? ''))
    if (!chk.ok) return NextResponse.json({ error: chk.reason }, { status: 400 })
    const review = await createReview(getDeps(), { url: chk.url.toString(), regulation: regulation as RegulationKind, user })
    return NextResponse.json({ id: review.id }, { status: 201 })
  } catch (e) { return fail(e) }
}
