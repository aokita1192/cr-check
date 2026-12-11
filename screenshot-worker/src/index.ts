import { launch } from '@cloudflare/playwright'

interface Env { BROWSER: Fetcher; API_KEY: string }

const TILE = 6000
const WIDTH = 1280
// 応答サイズ・メモリ対策: 撮影する高さの上限（超えた分は切り捨て、truncated: true を返す）
// スクロールで遅延読み込みを発火させる上限と揃える。それ以降は読み込まれていないため撮っても意味がない
// 長い記事向けに 300000px（タイル最大50枚）。1回の応答に全タイルを載せるとメモリ・時間の上限に当たるため、
// from / count で分割して呼べる（呼び出し側が複数回に分けて撮影する）
const MAX_HEIGHT = 300000

// 定数時間比較（SHA-256 で長さを揃えてから比較）
async function safeEqual(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder()
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ])
  return (crypto.subtle as unknown as { timingSafeEqual(a: ArrayBuffer, b: ArrayBuffer): boolean }).timingSafeEqual(ha, hb)
}

// 内部ネットワーク向け（SSRF）を弾く。http(s) のみ許可し、ローカル/プライベート/メタデータ宛は拒否
function isBlockedUrl(raw: string): boolean {
  let u: URL
  try { u = new URL(raw) } catch { return true }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return true
  const host = u.hostname.toLowerCase().replace(/\.$/, '')
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return true
  if (host.includes(':') || host.startsWith('[')) return true // IPv6 リテラルは全て拒否
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) return true // 整数/16進表記のIP
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])]
    if (a === 0 || a === 10 || a === 127 || a >= 224) return true
    if (a === 169 && b === 254) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 100 && b >= 64 && b <= 127) return true
  }
  return false
}

// GET /?url=<記事URL>[&from=<開始タイル番号>&count=<枚数>&h=<高さ固定>]
//   → { height, width, totalTiles, from, tiles: [base64 png, ...] }
// from>0 の呼び出しは blocks を返さない（先頭の呼び出しだけで足りるため）。h は2回目以降に高さを揃えるために渡す
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // 公開URLなので、共有シークレットのない呼び出しは拒否（無料枠の浪費・任意URL撮影の防止）
    if (!env.API_KEY || !(await safeEqual(request.headers.get('x-api-key') ?? '', env.API_KEY))) return Response.json({ error: 'unauthorized' }, { status: 401 })

    const target = new URL(request.url).searchParams.get('url')
    if (!target || !/^https?:\/\//.test(target)) return Response.json({ error: 'url required' }, { status: 400 })
    if (isBlockedUrl(target)) return Response.json({ error: 'url not allowed' }, { status: 400 })

    const sp = new URL(request.url).searchParams
    const num = (k: string) => { const n = Number(sp.get(k)); return Number.isInteger(n) && n > 0 ? n : 0 }
    const from = Math.max(0, Math.floor(Number(sp.get('from')) || 0))
    const count = num('count') // 0 = 最後まで
    const forcedH = num('h')
    const scrollMax = count ? Math.min(MAX_HEIGHT, (from + count) * TILE) : MAX_HEIGHT

    const t0 = Date.now()
    let browser: Awaited<ReturnType<typeof launch>> | undefined
    try {
      browser = await launch(env.BROWSER)
      const page = await browser.newPage({ viewport: { width: WIDTH, height: 800 } })
      // リダイレクト先やサブリソースも内部アドレスなら中断
      await page.route('**/*', (route) => (isBlockedUrl(route.request().url()) ? route.abort() : route.continue()))
      await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 30000 })
      await page.waitForTimeout(1000)

      // 遅延読み込みを発火させるため、下までスクロール
      // スクロール中だけビューポートを高くして歩数を減らす（遅延読み込みは各領域が画面に入れば発火する）。
      // ループはページ内で一括実行して往復も減らし、終わったら元のビューポートに戻す
      const SCROLL_VH = 3200
      await page.setViewportSize({ width: WIDTH, height: SCROLL_VH })
      await page.evaluate(async ({ max, step }) => {
        let h = document.documentElement.scrollHeight
        for (let y = 0; y < h && y < max; y += step) {
          window.scrollTo(0, y)
          await new Promise((r) => setTimeout(r, 100))
          h = document.documentElement.scrollHeight
        }
      }, { max: scrollMax, step: SCROLL_VH })
      await page.setViewportSize({ width: WIDTH, height: 800 })
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.waitForTimeout(400)
      let h = await page.evaluate(() => document.documentElement.scrollHeight)
      const truncated = h > MAX_HEIGHT
      if (truncated) h = MAX_HEIGHT
      if (forcedH) h = Math.min(forcedH, MAX_HEIGHT) // 2回目以降: 先頭の呼び出しと高さを揃える
      const totalTiles = Math.ceil(h / TILE)

      // 文字ブロック（葉のブロック）の位置。AI指摘の引用文をスクショ上で探すために使う
      const blocks = from > 0 ? [] : await page.evaluate(() => {
        const out: { text: string; x: number; y: number; w: number; h: number }[] = []
        const isBlock = (el: Element) => getComputedStyle(el).display !== 'inline'
        for (const el of Array.from(document.body.querySelectorAll('*'))) {
          if (out.length >= 1500) break
          if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'IMG'].includes(el.tagName.toUpperCase()) || !isBlock(el)) continue
          const text = ((el as HTMLElement).innerText ?? '').replace(/\s+/g, ' ').trim()
          if (!text) continue
          if (Array.from(el.children).some(c => isBlock(c) && ((c as HTMLElement).innerText ?? '').trim())) continue
          const r = el.getBoundingClientRect()
          if (r.width < 2 || r.height < 2) continue
          out.push({ text: text.slice(0, 3000), x: Math.round(r.left + window.scrollX), y: Math.round(r.top + window.scrollY), w: Math.round(r.width), h: Math.round(r.height) })
        }
        return out
      })

      // fullPage + clip は Chromium の描画上限(約16384px)を超えた位置が空白になるため、
      // ビューポートをスクロールしながら撮る。固定/スティッキー要素は全タイルに写り込むので非表示にする
      await page.addStyleTag({ content: '*{scroll-behavior:auto !important}' })
      await page.evaluate(() => {
        for (const el of Array.from(document.querySelectorAll('*'))) {
          const pos = getComputedStyle(el).position
          if (pos === 'fixed' || pos === 'sticky') (el as HTMLElement).style.setProperty('display', 'none', 'important')
        }
      })
      await page.setViewportSize({ width: WIDTH, height: TILE })
      await page.waitForTimeout(300)
      const tiles: string[] = []
      const end = count ? Math.min(totalTiles, from + count) : totalTiles
      for (let i = from; i < end; i++) {
        const y = i * TILE
        const th = Math.min(TILE, h - y)
        const sy = await page.evaluate(async (v) => {
          window.scrollTo(0, v)
          await new Promise((r) => setTimeout(r, 300))
          return Math.round(window.scrollY)
        }, y)
        const buf = await page.screenshot({ clip: { x: 0, y: y - sy, width: WIDTH, height: th } })
        tiles.push(buf.toString('base64'))
      }
      return Response.json({ height: h, width: WIDTH, tileHeight: TILE, totalTiles, from, tiles, blocks, truncated, ms: Date.now() - t0 })
    } catch (e) {
      console.error('screenshot failed', target, e) // 詳細はログのみ。応答には出さない
      // 無料枠のブラウザ起動制限（20秒に1回）。呼び出し側が待って再試行できるよう 429 で返す
      if (/\b429\b|rate limit/i.test(String((e as Error)?.message ?? e))) return Response.json({ error: 'rate limited' }, { status: 429, headers: { 'Retry-After': '21' } })
      return Response.json({ error: 'screenshot failed' }, { status: 502 })
    } finally {
      await browser?.close().catch(() => {})
    }
  },
}
