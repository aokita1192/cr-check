import { launch } from '@cloudflare/playwright'

interface Env { BROWSER: Fetcher; API_KEY: string }

const TILE = 6000
const WIDTH = 1280

// GET /?url=<記事URL> → { height, width, tiles: [base64 png, ...] }
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // 公開URLなので、共有シークレットのない呼び出しは拒否（無料枠の浪費・任意URL撮影の防止）
    if (!env.API_KEY || request.headers.get('x-api-key') !== env.API_KEY) return Response.json({ error: 'unauthorized' }, { status: 401 })

    const target = new URL(request.url).searchParams.get('url')
    if (!target || !/^https?:\/\//.test(target)) return Response.json({ error: 'url required' }, { status: 400 })

    const t0 = Date.now()
    let browser: Awaited<ReturnType<typeof launch>> | undefined
    try {
      browser = await launch(env.BROWSER)
      const page = await browser.newPage({ viewport: { width: WIDTH, height: 800 } })
      await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 30000 })
      await page.waitForTimeout(1000)

      // 遅延読み込みを発火させるため、下までスクロール
      let h = await page.evaluate(() => document.documentElement.scrollHeight)
      for (let y = 0; y < h && y < 60000; y += 800) {
        await page.evaluate((v) => window.scrollTo(0, v), y)
        await page.waitForTimeout(100)
        h = await page.evaluate(() => document.documentElement.scrollHeight)
      }
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.waitForTimeout(400)
      h = await page.evaluate(() => document.documentElement.scrollHeight)

      // 文字ブロック（葉のブロック）の位置。AI指摘の引用文をスクショ上で探すために使う
      const blocks = await page.evaluate(() => {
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

      const tiles: string[] = []
      for (let y = 0; y < h; y += TILE) {
        const buf = await page.screenshot({ fullPage: true, clip: { x: 0, y, width: WIDTH, height: Math.min(TILE, h - y) } })
        tiles.push(buf.toString('base64'))
      }
      return Response.json({ height: h, width: WIDTH, tileHeight: TILE, tiles, blocks, ms: Date.now() - t0 })
    } catch (e) {
      return Response.json({ error: String(e), stack: (e as Error)?.stack?.split('\n').slice(0, 4) }, { status: 502 })
    } finally {
      await browser?.close().catch(() => {})
    }
  },
}
