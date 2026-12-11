import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { verifyToken } from '@/lib/auth-token'


const adminEmails = () => (process.env.ADMIN_EMAILS ?? 'aokita@mota.inc')
  .split(',').map(e => e.trim().toLowerCase())

function getAdminClient() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
  // プレースホルダーや未設定の場合はエラーにする（JWTは必ず "eyJ" で始まる）
  if (!key.startsWith('eyJ')) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY が未設定です。Supabase ダッシュボード → Project Settings → API → service_role のキーを .env.local に設定してください。')
  }
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, key)
}

export async function GET(request: NextRequest) {
  const token = request.cookies.get('auth_token')?.value
  const payload = token ? await verifyToken(token) : null

  if (!payload || !adminEmails().includes(payload.email.toLowerCase())) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const admin = getAdminClient()

  const { data: logs, error } = await admin
    .from('usage_logs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(5000)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // 集計・期間絞り込みはクライアント側で行う（UTC基準）
  const num = (v: unknown) => (typeof v === 'number' && isFinite(v) ? v : 0)
  const logs2 = (logs ?? []).map(l => {
    const m = (l.metadata ?? {}) as Record<string, unknown>
    return {
      id: l.id as string,
      user_email: (l.user_email ?? '') as string,
      action: l.action as string,
      cost_usd: Number(l.cost_usd ?? 0),
      created_at: l.created_at as string,
      input_tokens: num(m.input_tokens),
      output_tokens: num(m.output_tokens),
    }
  })

  return NextResponse.json({ logs: logs2 })
}
