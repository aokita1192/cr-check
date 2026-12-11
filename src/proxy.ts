import { NextRequest, NextResponse } from 'next/server'
import { verifyToken } from '@/lib/auth-token'

const allowedEmails = () => (process.env.ALLOWED_EMAILS ?? 'aokita@mota.inc')
  .split(',').map(e => e.trim().toLowerCase())
const adminEmails = () => (process.env.ADMIN_EMAILS ?? 'aokita@mota.inc')
  .split(',').map(e => e.trim().toLowerCase())

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl

  // 共有用レビューURL：記事レビュー画面と、閲覧・コメント操作のAPIだけログイン不要
  // （AI判定・再取得・比較・新規作成はログイン必須のまま）
  const method = request.method
  if (
    /^\/article\/[0-9a-f-]{36}\/?$/i.test(pathname) ||
    (method === 'GET' && /^\/api\/article-check\/reviews\/[0-9a-f-]{36}(\/tiles)?\/?$/i.test(pathname)) ||
    (method === 'POST' && /^\/api\/article-check\/reviews\/[0-9a-f-]{36}\/comments\/?$/i.test(pathname)) ||
    (['PATCH', 'DELETE'].includes(method) && /^\/api\/article-check\/reviews\/[0-9a-f-]{36}\/comments\/[0-9a-f-]{36}\/?$/i.test(pathname))
  ) {
    return NextResponse.next()
  }

  // 認証不要のパス
  if (
    pathname.startsWith('/login') ||
    pathname.startsWith('/share/') ||
    pathname.startsWith('/api/auth') ||
    pathname.startsWith('/api/video/') ||
    pathname.startsWith('/api/video-drive/') ||
    pathname.startsWith('/api/screenshot') ||
    pathname.startsWith('/_next') ||
    pathname === '/favicon.ico'
  ) {
    return NextResponse.next()
  }

  const token = request.cookies.get('auth_token')?.value

  if (!token) {
    const url = new URL('/login', request.url)
    url.searchParams.set('next', pathname)
    return NextResponse.redirect(url)
  }

  const payload = await verifyToken(token)

  if (!payload || !allowedEmails().includes(payload.email.toLowerCase())) {
    const res = NextResponse.redirect(new URL('/login', request.url))
    res.cookies.delete('auth_token')
    res.cookies.delete('user_email')
    return res
  }

  // /admin は管理者のみ
  if (pathname.startsWith('/admin') && !adminEmails().includes(payload.email.toLowerCase())) {
    return NextResponse.redirect(new URL('/', request.url))
  }

  return NextResponse.next()
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
