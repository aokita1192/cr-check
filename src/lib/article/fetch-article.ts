import { checkArticleUrl } from './domains'

export class ArticleFetchError extends Error {}

const MAX_BYTES = 3 * 1024 * 1024

/** 許可ドメインの記事HTMLを取得する。リダイレクトも1回ずつ許可ドメインか確認する（SSRF対策）。 */
export async function fetchArticleHtml(url: string, fetchImpl: typeof fetch = fetch, allow?: string[]): Promise<{ html: string; finalUrl: string }> {
  let current = url
  for (let hop = 0; hop < 4; hop++) {
    const chk = checkArticleUrl(current, allow)
    if (!chk.ok) throw new ArticleFetchError(chk.reason)
    let res: Response
    try {
      res = await fetchImpl(chk.url.toString(), {
        redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(20_000),
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; ArticleCheck/1.0)', accept: 'text/html,application/xhtml+xml' },
      })
    } catch { throw new ArticleFetchError('記事を取得できませんでした。URLを確認して、もう一度お試しください') }
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location')
      if (!loc) throw new ArticleFetchError('記事を取得できませんでした')
      current = new URL(loc, chk.url).toString()
      continue
    }
    if (!res.ok) throw new ArticleFetchError(`記事を取得できませんでした（HTTP ${res.status}）`)
    const type = res.headers.get('content-type') ?? ''
    if (!/html/i.test(type)) throw new ArticleFetchError('HTMLの記事ではありません')
    const buf = await res.arrayBuffer()
    if (buf.byteLength > MAX_BYTES) throw new ArticleFetchError('記事が大きすぎて取得できません')
    return { html: new TextDecoder('utf-8').decode(buf), finalUrl: chk.url.toString() }
  }
  throw new ArticleFetchError('リダイレクトが多すぎます')
}
