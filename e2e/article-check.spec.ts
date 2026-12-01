import { test, expect, type Page } from '@playwright/test'
import path from 'node:path'
import fs from 'node:fs'

const OUT = path.resolve(__dirname, '../../verification')
const shot = (page: Page, name: string) => page.screenshot({ path: path.join(OUT, `${name}.png`) })
const URL_ = 'https://halesee-hikkoshi.jp/howto/closet-mitsumori'

async function selectText(page: Page, needle: string) {
  await page.evaluate(n => {
    const root = document.querySelector('[data-testid=article-body]')!
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let t = w.nextNode(); t; t = w.nextNode()) {
      const i = (t as Text).data.indexOf(n)
      if (i >= 0) {
        const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + n.length)
        const s = getSelection()!; s.removeAllRanges(); s.addRange(r)
        root.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); return
      }
    }
    throw new Error('not found: ' + n)
  }, needle)
}
async function addHuman(page: Page, quote: string, text: string) {
  await page.getByRole('button', { name: '範囲選択', exact: true }).click()
  await selectText(page, quote)
  await page.locator('#draft-text').fill(text)
  await page.getByRole('button', { name: 'コメントを追加' }).click()
  await expect(page.getByTestId('draft')).toHaveCount(0)
}
const pct = async (page: Page) => Number((await page.locator('[aria-live=polite]').first().innerText()).replace('%', ''))
async function waitPct(page: Page, min: number) {
  await expect.poll(() => pct(page), { timeout: 90_000, intervals: [300] }).toBeGreaterThanOrEqual(min)
}

test('記事チェック 通し検証', async ({ page }) => {
  const errors: string[] = []
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  page.on('pageerror', e => errors.push(String(e)))
  fs.mkdirSync(OUT, { recursive: true })

  // ログイン（既存のまま）→ ホームの「記事チェック」から開始
  await page.goto('/login')
  await page.getByPlaceholder('name@mota.inc').fill('aokita@mota.inc')
  await page.getByRole('button', { name: 'ログイン', exact: true }).click()
  await page.waitForURL('/')
  await page.getByRole('tab', { name: '記事', exact: true }).click()
  await shot(page, '00_home_article_check')
  // 許可されていないドメイン → エラー表示
  await page.locator('#ac-url').fill('https://evil.test/x')
  await page.getByRole('button', { name: /記事チェックを開始/ }).click()
  await expect(page.locator('[role=alert]:not(#__next-route-announcer__)')).toContainText('許可されていないドメイン')
  await shot(page, '00b_home_domain_error')
  errors.length = 0 // 上の400は「許可外ドメインを拒否する」ことを確認するための想定内のエラー
  await page.locator('#ac-url').fill(URL_)
  await page.getByRole('radio', { name: '引越し' }).click()
  await page.getByRole('button', { name: /記事チェックを開始/ }).click()
  await page.waitForURL(/\/article\/[0-9a-f-]+$/)
  const reviewUrl = page.url()

  // 人のコメント2件
  await addHuman(page, '78.0%', '調査の注釈が必要です。\n↓\n※HALESEE引越し見積もり調べ（2026年10月、n=200）')
  await addHuman(page, '最大10社', '注釈必要です。\n↓\n※エリアにより異なる')
  await page.getByTestId('article-scroll').evaluate(e => e.scrollTo(0, 0))
  await page.getByTestId('article-scroll').evaluate(e => e.scrollTo(0, 380))
  await shot(page, '10_review_initial')

  // 範囲選択：空のときは追加できない／段落をまたぐとエラー
  await page.getByRole('button', { name: '範囲選択', exact: true }).click()
  await selectText(page, '見られたくないものは')
  await expect(page.getByRole('button', { name: 'コメントを追加' })).toBeDisabled()
  await shot(page, '11_review_range_select')
  await page.locator('#draft-text').fill('例：確認用の指摘です。')
  await expect(page.getByRole('button', { name: 'コメントを追加' })).toBeEnabled()
  await shot(page, '12_review_range_comment_draft')
  await page.getByRole('button', { name: 'キャンセル' }).click()
  const heads = page.locator('[data-testid=article-body] h2').first()
  const p1 = page.locator('[data-testid=article-body] p').nth(4)
  await page.getByTestId('article-scroll').evaluate(e => e.scrollTo(0, 0))
  const a = await heads.boundingBox(), b = await p1.boundingBox()
  await page.mouse.move(a!.x + 20, a!.y + a!.height / 2); await page.mouse.down()
  await page.mouse.move(b!.x + 200, b!.y + b!.height / 2, { steps: 8 }); await page.mouse.up()
  // 段落をまたぐ範囲も、そのまま指摘できる
  await expect(page.getByTestId('draft')).toBeVisible()
  await expect(page.getByTestId('draft')).toContainText('見積もりで見られやすい場所')
  await expect(page.getByTestId('draft')).toContainText('見積もりでは、荷物の量を')
  await shot(page, '11b_range_across_paragraphs')
  await page.getByRole('button', { name: 'キャンセル' }).click()
  await page.getByRole('button', { name: /範囲選択中/ }).click()

  // AI判定：進行 → 結果
  await page.getByRole('button', { name: 'AI判定', exact: true }).click()
  await waitPct(page, 36); await shot(page, '13_ai_progress_36')
  await waitPct(page, 78); await shot(page, '14_ai_progress_78')
  await expect(page.getByRole('dialog', { name: 'AI判定の結果' })).toBeVisible({ timeout: 60_000 })
  await expect(page.getByTestId('ai-counts')).toContainText('採用 3')
  await shot(page, '15_ai_result_popup')
  // 1件を不採用、1件を編集
  const dlg = page.getByRole('dialog')
  await dlg.getByTestId('finding').nth(1).getByRole('radio', { name: '不採用' }).click()
  await dlg.getByTestId('finding').nth(0).locator('textarea').fill('「必ず」は断定表現です。「見られることが多い」などの表現に直してください。')
  await expect(page.getByTestId('ai-counts')).toContainText('不採用 1')
  await shot(page, '16_ai_result_edit_reject')
  await dlg.getByRole('button', { name: /採用した2件を修正コメントに追加/ }).click()
  await expect(page.getByTestId('comment-count')).toHaveText('4')
  await expect(page.getByTestId('comment-card').nth(2)).toHaveAttribute('data-selected', 'true')
  await page.waitForTimeout(900)
  await shot(page, '17_after_add_scrolled')
  // 開き直し（追加済み表示）。Esc で閉じる
  await page.getByRole('button', { name: /AI判定の結果を開く/ }).click()
  await expect(page.getByRole('dialog')).toContainText('修正コメント No.3 に追加済み')
  await expect(page.getByRole('dialog')).toContainText('修正コメント No.4 に追加済み')
  await shot(page, '18_popup_reopened_added_state')
  // フォーカスが外へ出ない
  for (let i = 0; i < 14; i++) await page.keyboard.press('Tab')
  expect(await page.evaluate(() => !!document.activeElement?.closest('[role=dialog]'))).toBe(true)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // 修正済み
  await page.getByTestId('comment-card').nth(0).getByRole('checkbox').click()
  await expect(page.getByTestId('comment-card').nth(0)).toHaveAttribute('data-status', 'done')
  await expect(page.getByTestId('comment-card').nth(0).getByRole('checkbox')).toContainText('修正済み')
  await page.getByTestId('comment-card').nth(2).click()
  await page.waitForTimeout(900)
  await shot(page, '19_comment_done_and_selected')
  await page.locator('aside').screenshot({ path: path.join(OUT, '19b_detail_comment_panel.png') })

  // 2回目のAI判定：新しい指摘なし
  await page.getByRole('button', { name: 'AI判定', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'AI判定の結果' })).toBeVisible({ timeout: 90_000 })
  await expect(page.getByRole('dialog')).toContainText('新しい指摘はありませんでした。前回の結果を表示しています。')
  await shot(page, '20_second_ai_no_new')
  // 残りの1件（A2）も採用して追加 → 比較用に5件にそろえる
  await page.getByRole('dialog').getByTestId('finding').nth(1).getByRole('radio', { name: '採用', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: /採用した1件を修正コメントに追加/ }).click()
  await expect(page.getByTestId('comment-count')).toHaveText('5')
  // コメントを削除すると未追加に戻る（5番目を削除→再追加）
  await page.getByTestId('comment-card').nth(4).getByRole('button', { name: '削除' }).click()
  await expect(page.getByTestId('comment-count')).toHaveText('4')
  await page.getByRole('button', { name: /AI判定の結果を開く（追加済み 2 \/ 3件）/ }).click()
  await expect(page.getByTestId('finding').nth(1)).toContainText('採用')
  await page.getByRole('dialog').getByRole('button', { name: /採用した1件を修正コメントに追加/ }).click()
  await expect(page.getByTestId('comment-count')).toHaveText('5')

  // 中止
  await page.getByRole('button', { name: 'AI判定', exact: true }).click()
  await expect(page.getByRole('button', { name: '中止する' })).toBeVisible()
  await page.getByRole('button', { name: '中止する' }).click()
  await expect(page.getByRole('button', { name: '中止する' })).toHaveCount(0)

  // 1280px でも崩れない
  await page.setViewportSize({ width: 1280, height: 800 })
  await shot(page, '10_review_1280')
  await page.setViewportSize({ width: 1440, height: 900 })

  // 比較
  await page.getByRole('link', { name: '修正済みと見比べる' }).click()
  await expect(page.getByTestId('fixed-count')).toContainText('/ 5 件', { timeout: 30_000 })
  await expect(page.locator('[data-testid=scroll-after] .pin')).toHaveCount(5)
  await page.waitForTimeout(500)
  await shot(page, '30_compare_initial')
  await page.getByTestId('comment-card').nth(3).click()
  await page.waitForTimeout(1200)
  await shot(page, '31_compare_comment_click_sync_scroll')
  // 同期スクロール：左を動かすと右も動く
  const r0 = await page.getByTestId('scroll-after').evaluate(e => e.scrollTop)
  await page.getByTestId('scroll-before').evaluate(e => e.scrollTo(0, 0))
  await page.waitForTimeout(500)
  const r1 = await page.getByTestId('scroll-after').evaluate(e => e.scrollTop)
  expect(r1).not.toBe(r0)

  await page.getByTestId('scroll-before').evaluate(e => e.scrollTo(0, 400))
  await page.getByRole('button', { name: 'AIで修正を確認' }).click()
  await waitPct(page, 50); await shot(page, '32_compare_ai_check_progress')
  await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 90_000 })
  await expect(page.getByTestId('fixed-count')).toContainText('4')
  await expect(page.locator('[role=alert]:not(#__next-route-announcer__)')).toContainText('1件が直っていません。右側の記事で、赤い「!」の箇所を確認してください。')
  await shot(page, '33_compare_after_ai_check')
  // 手動で修正済みにしたコメント(1)は上書きされない / 再指摘は3番
  await expect(page.locator('[data-testid=scroll-after] .pin-reopen')).toHaveCount(1)
  await expect(page.locator('[data-testid=scroll-after] .pin-done')).toHaveCount(4)
  // 差分オフ・未修正の指摘を選択
  await page.getByRole('switch', { name: '差分を表示' }).click()
  await page.getByTestId('comment-card').filter({ hasText: '必ずと言っていいほど見られます' }).first().click()
  await page.waitForTimeout(1200)
  await expect(page.locator('[data-testid=scroll-after] ins.diff')).toHaveCount(0)
  await shot(page, '34_compare_diff_off_unfixed_item')
  await page.getByRole('switch', { name: '差分を表示' }).click()
  await page.getByTestId('comment-card').nth(0).click()
  await page.waitForTimeout(1200)
  expect(await page.locator('[data-testid=scroll-after] ins.diff').count()).toBeGreaterThan(0)
  await shot(page, '35_compare_diff_on_fixed_item')
  await page.setViewportSize({ width: 1280, height: 800 })
  await shot(page, '30_compare_1280')

  // 動画側の「修正済みにする」ボタンと同じ部品を共有していることは、型・単体で確認
  expect(errors.filter(e => !/favicon|Download the React DevTools/.test(e))).toEqual([])
  expect(reviewUrl).toContain('/article/')
})
