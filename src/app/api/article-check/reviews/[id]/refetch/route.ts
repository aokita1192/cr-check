import { NextRequest, NextResponse } from 'next/server'
import { refetch } from '@/lib/article/service'
import { getDeps } from '@/lib/article/runtime'
import { fail, userOf, type Ctx } from '@/lib/article/api-util'

export const maxDuration = 60

export async function POST(req: NextRequest, { params }: Ctx<{ id: string }>) {
  if (!(await userOf(req))) return NextResponse.json({ error: 'ログインが必要です' }, { status: 401 })
  try {
    const { id } = await params
    return NextResponse.json({ snapshot: await refetch(getDeps(), id) }, { status: 201 })
  } catch (e) { return fail(e) }
}
