import { NextRequest, NextResponse } from 'next/server'
import { verifyToken } from '@/lib/auth-token'
import { ServiceError } from './service'
import { RegulationError } from './regulations'
import { ArticleFetchError } from './fetch-article'

export async function userOf(req: NextRequest): Promise<string | null> {
  const t = req.cookies.get('auth_token')?.value
  const p = t ? await verifyToken(t) : null
  return p?.email ?? null
}

export function fail(e: unknown) {
  if (e instanceof ServiceError) return NextResponse.json({ error: e.message }, { status: e.status })
  if (e instanceof ArticleFetchError) return NextResponse.json({ error: e.message }, { status: 422 })
  if (e instanceof RegulationError) return NextResponse.json({ error: e.message }, { status: 502 })
  console.error('[article-check]', e)
  return NextResponse.json({ error: '処理に失敗しました。もう一度お試しください' }, { status: 500 })
}

export type Ctx<P extends Record<string, string>> = { params: Promise<P> }
