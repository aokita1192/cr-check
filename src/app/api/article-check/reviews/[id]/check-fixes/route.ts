import { NextRequest, NextResponse } from 'next/server'
import { checkFixes } from '@/lib/article/service'
import { getDeps } from '@/lib/article/runtime'
import { AI_FAILED_MESSAGE, AiParseError, AiTimeoutError } from '@/lib/article/ai'
import { fail, userOf, type Ctx } from '@/lib/article/api-util'

export const maxDuration = 120

export async function POST(req: NextRequest, { params }: Ctx<{ id: string }>) {
  if (!(await userOf(req))) return NextResponse.json({ error: 'ログインが必要です' }, { status: 401 })
  try {
    const { id } = await params
    return NextResponse.json({ comments: await checkFixes(getDeps(), id, { signal: req.signal }) })
  } catch (e) {
    if (e instanceof AiParseError || e instanceof AiTimeoutError) return NextResponse.json({ error: AI_FAILED_MESSAGE }, { status: 502 })
    return fail(e)
  }
}
