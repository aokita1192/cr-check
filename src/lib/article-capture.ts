import { getCloudflareContext } from '@opennextjs/cloudflare'
import { getR2Object, putR2Object } from '@/lib/s3'

/**
 * 記事スクリーンショットの分割撮影（Cloudflare Worker: screenshot-worker）。
 * 1枚撮りは撮影サービス側の描画上限(約16000px)で末尾が欠けるため、縦に分割して撮影し、
 * プロジェクト作成時のスナップショットとして R2 に保存する（コメントの相対座標を固定するため）。
 */
export type TextBlock = { text: string; x: number; y: number; w: number; h: number }
export type ArticleMeta = { height: number; width: number; tileCount: number; capturedAt: string; /** 文字ブロックの位置（撮影幅・スクショ上端基準のピクセル）。古い撮影には無い */ blocks?: TextBlock[] }

/** 1回のワーカー呼び出しで撮るタイル枚数（6000px × 8 = 48000px） */
const CHUNK_TILES = 8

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

type WorkerResult = { height: number; width: number; tiles: string[]; blocks?: TextBlock[]; totalTiles?: number }

/** from/count/height を渡すと、そのタイル範囲だけを撮影する（長い記事を分割して撮るため）。 */
async function callWorker(url: string, range?: { from: number; count: number; height: number }): Promise<WorkerResult> {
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
    const rangeQuery = range ? `&from=${range.from}&count=${range.count}&h=${range.height}` : ''
    const target = `${binding ? 'https://screenshot-worker' : base}/?url=${encodeURIComponent(url)}${rangeQuery}`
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

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** 無料枠は新しいブラウザの起動が20秒に1回まで（429）。分割撮影の2回目以降は、待って再試行する */
async function callWorkerWithRetry(url: string, range: { from: number; count: number; height: number }): Promise<WorkerResult> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await callWorker(url, range)
    } catch (e) {
      if (attempt >= 3 || !/\b429\b/.test(String((e as Error)?.message))) throw e
      await sleep(21000)
    }
  }
}

/** 既に保存済みなら再撮影しない。失敗時は例外（呼び出し側で thum.io にフォールバック）。 */
export async function captureArticle(projectId: string, url: string): Promise<ArticleMeta> {
  const existing = await getArticleMeta(projectId)
  if (existing) return existing

  // 1回目は先頭 CHUNK_TILES 枚。残りがあれば同じ高さを指定して順に撮る（1回の応答サイズ・撮影時間を抑える）
  const first = await callWorkerWithRetry(url, { from: 0, count: CHUNK_TILES, height: 0 })
  const saveTiles = (d: WorkerResult, offset: number) =>
    Promise.all(d.tiles.map((b64, i) => putR2Object(tileKey(projectId, offset + i), Buffer.from(b64, 'base64'), 'image/png')))
  await saveTiles(first, 0)
  const total = first.totalTiles ?? first.tiles.length
  for (let from = first.tiles.length; from < total; from += CHUNK_TILES) {
    const next = await callWorkerWithRetry(url, { from, count: CHUNK_TILES, height: first.height })
    if (!next.tiles.length) throw new Error('worker returned no tiles for a later chunk')
    await saveTiles(next, from)
  }
  const meta: ArticleMeta = { height: first.height, width: first.width, tileCount: total, capturedAt: new Date().toISOString(), blocks: first.blocks }
  // meta は最後に書く（meta がある = 全タイル保存済み）
  await putR2Object(metaKey(projectId), JSON.stringify(meta), 'application/json')
  return meta
}
