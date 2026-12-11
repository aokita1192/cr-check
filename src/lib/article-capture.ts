import { getCloudflareContext } from '@opennextjs/cloudflare'
import { getR2Object, putR2Object } from '@/lib/s3'

/**
 * 記事スクリーンショットの分割撮影（Cloudflare Worker: screenshot-worker）。
 * 1枚撮りは撮影サービス側の描画上限(約16000px)で末尾が欠けるため、縦に分割して撮影し、
 * プロジェクト作成時のスナップショットとして R2 に保存する（コメントの相対座標を固定するため）。
 */
export type TextBlock = { text: string; x: number; y: number; w: number; h: number }
export type ArticleMeta = { height: number; width: number; tileCount: number; capturedAt: string; /** 文字ブロックの位置（撮影幅・スクショ上端基準のピクセル）。古い撮影には無い */ blocks?: TextBlock[] }

const metaKey = (projectId: string) => `articles/${projectId}/meta.json`
export const tileKey = (projectId: string, i: number) => `articles/${projectId}/tile${i}.png`

export async function getArticleMeta(projectId: string): Promise<ArticleMeta | null> {
  const buf = await getR2Object(metaKey(projectId))
  return buf ? (JSON.parse(buf.toString('utf8')) as ArticleMeta) : null
}

export async function getArticleTile(projectId: string, i: number): Promise<Buffer | null> {
  return getR2Object(tileKey(projectId, i))
}

/**
 * ブラウザに渡すタイル画像のURL。R2_PUBLIC_URL があれば R2 から直接配信（Vercel を経由せず Fast Origin Transfer を消費しない）。
 * 未設定なら従来どおり API 経由（proxyPath）。?v= は再撮影時にキャッシュを無効化するため。
 */
export function articleTileUrl(projectId: string, i: number, meta: ArticleMeta, proxyPath: string): string {
  const base = process.env.R2_PUBLIC_URL?.trim().replace(/\/+$/, '')
  if (!base) return proxyPath
  return `${base}/${tileKey(projectId, i)}?v=${encodeURIComponent(meta.capturedAt)}`
}

async function callWorker(url: string): Promise<{ height: number; width: number; tiles: string[]; blocks?: TextBlock[] }> {
  const key = process.env.SCREENSHOT_WORKER_KEY
  if (!key) throw new Error('screenshot worker not configured')
  // 同一アカウントの workers.dev への fetch は 1042 で拒否されるため、サービスバインディングを優先する
  let binding: { fetch: typeof fetch } | undefined
  try { binding = (getCloudflareContext().env as { SCREENSHOT_WORKER?: { fetch: typeof fetch } }).SCREENSHOT_WORKER } catch {}
  // https:// の付け忘れや末尾スラッシュがあっても動くように正規化する
  const rawBase = process.env.SCREENSHOT_WORKER_URL?.trim()
  const base = rawBase ? (/^https?:\/\//.test(rawBase) ? rawBase : `https://${rawBase}`).replace(/\/+$/, '') : undefined
  if (!binding && !base) throw new Error('screenshot worker not configured')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 55000)
  try {
    const target = `${binding ? 'https://screenshot-worker' : base}/?url=${encodeURIComponent(url)}`
    const res = await (binding ? binding.fetch.bind(binding) : fetch)(target, {
      headers: { 'x-api-key': key },
      signal: controller.signal,
      cache: 'no-store',
    })
    const data = await res.json().catch(() => null)
    if (!res.ok || !data?.tiles?.length) throw new Error(`worker failed: ${res.status} ${data?.error ?? ''}`.slice(0, 200))
    return data
  } finally {
    clearTimeout(timer)
  }
}

/** 既に保存済みなら再撮影しない。失敗時は例外（呼び出し側で thum.io にフォールバック）。 */
export async function captureArticle(projectId: string, url: string): Promise<ArticleMeta> {
  const existing = await getArticleMeta(projectId)
  if (existing) return existing

  const data = await callWorker(url)
  await Promise.all(data.tiles.map((b64, i) => putR2Object(tileKey(projectId, i), Buffer.from(b64, 'base64'), 'image/png')))
  const meta: ArticleMeta = { height: data.height, width: data.width, tileCount: data.tiles.length, capturedAt: new Date().toISOString(), blocks: data.blocks }
  // meta は最後に書く（meta がある = 全タイル保存済み）
  await putR2Object(metaKey(projectId), JSON.stringify(meta), 'application/json')
  return meta
}
