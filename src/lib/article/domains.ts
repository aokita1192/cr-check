/** 許可ドメイン。環境変数 ARTICLE_ALLOWED_DOMAINS（カンマ区切り）を設定したときだけ制限する。未設定なら制限なし（内部アドレスは常に拒否）。 */
export function allowedDomains(): string[] {
  return (process.env.ARTICLE_ALLOWED_DOMAINS ?? '')
    .split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
}

const PRIVATE_V4 = [/^127\./, /^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^169\.254\./, /^0\./]

export type UrlCheck = { ok: true; url: URL } | { ok: false; reason: string }

export function checkArticleUrl(input: string, allow: string[] = allowedDomains()): UrlCheck {
  let u: URL
  try { u = new URL(input.trim()) } catch { return { ok: false, reason: 'URLの形式が正しくありません' } }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, reason: 'http または https のURLを入力してください' }
  if (u.username || u.password) return { ok: false, reason: 'URLにユーザー情報は含められません' }
  const host = u.hostname.toLowerCase().replace(/\.$/, '')
  if (host === 'localhost' || host.includes(':') || PRIVATE_V4.some(r => r.test(host)) || /^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    return { ok: false, reason: 'このURLは取得できません' }
  }
  const ok = allow.length === 0 || allow.some(d => host === d || host.endsWith('.' + d))
  if (!ok) return { ok: false, reason: `許可されていないドメインです（許可：${allow.join('、')}）` }
  return { ok: true, url: u }
}
