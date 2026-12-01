import { describe, it, expect, vi } from 'vitest'
import { numberComments } from '../numbering'
import { buildAnchor, locate } from '../anchor'
import { dedupeFindings, findingKey, releaseFindings, validateFindings, type RawFinding } from '../findings'
import { applyFixCheck, toggleManual } from '../transitions'
import { htmlToSnapshotParts, extractArticleHtml, scopeArticleCss } from '../sanitize'
import { checkArticleUrl } from '../domains'
import { mapParagraphs, diffRanges } from '../compare'
import { AFTER_HTML, BEFORE_HTML } from '../fixture'
import type { AiFinding, Comment } from '../types'

const mk = (id: string, t: string, extra: Partial<Comment> = {}): Comment => ({
  id, reviewId: 'r', source: 'human', text: 'x', quote: 'q',
  anchor: { paragraphId: 'p0', before: '', after: '', start: 0 }, status: 'open', createdBy: 'a', createdAt: t, ...extra,
})

describe('番号', () => {
  it('作成順に1から振る', () => {
    const m = numberComments([mk('b', '2026-01-01T00:00:02Z'), mk('a', '2026-01-01T00:00:01Z'), mk('c', '2026-01-01T00:00:03Z')])
    expect([m.get('a'), m.get('b'), m.get('c')]).toEqual([1, 2, 3])
  })
  it('削除したら振り直す', () => {
    const cs = [mk('a', '2026-01-01T00:00:01Z'), mk('b', '2026-01-01T00:00:02Z'), mk('c', '2026-01-01T00:00:03Z')]
    const m = numberComments(cs.filter(c => c.id !== 'a'))
    expect([m.get('b'), m.get('c')]).toEqual([1, 2])
  })
  it('同時刻は入力順で安定', () => {
    const m = numberComments([mk('a', 'T'), mk('b', 'T')])
    expect([m.get('a'), m.get('b')]).toEqual([1, 2])
  })
})

describe('位置の特定', () => {
  it('同じ文字列が複数ある場合は文脈で見分ける', () => {
    const text = '最大10社の比較。別の話で最大10社と書く。'
    const paragraphs = [{ id: 'p0', text }]
    const second = text.lastIndexOf('最大10社')
    const a = buildAnchor('p0', text, second, '最大10社')
    expect(locate(paragraphs, '最大10社', a)).toEqual({ paragraphId: 'p0', start: second, end: second + '最大10社'.length })
    const first = buildAnchor('p0', text, 0, '最大10社')
    expect(locate(paragraphs, '最大10社', first)!.start).toBe(0)
  })
  it('インラインのタグをまたぐ場合（textContent 上で連続していれば見つかる）', () => {
    const { paragraphs } = htmlToSnapshotParts('<p>必ず<b>最安</b>の業者が<a href="https://x.test">見つかります</a>。</p>')
    expect(paragraphs[0].text).toBe('必ず最安の業者が見つかります。')
    const a = buildAnchor('p0', paragraphs[0].text, 0, '必ず最安の業者が見つかります')
    expect(locate(paragraphs, '必ず最安の業者が見つかります', a)).toEqual({ paragraphId: 'p0', start: 0, end: '必ず最安の業者が見つかります'.length })
  })
  it('本文が変わって見つからない場合は null', () => {
    const a = buildAnchor('p0', 'abc必ず最安def', 3, '必ず最安')
    expect(locate([{ id: 'p0', text: 'abcdef' }], '必ず最安', a)).toBeNull()
  })
  it('段落が移動しても文脈で追う', () => {
    const a = buildAnchor('p0', 'あ最大10社い', 1, '最大10社')
    expect(locate([{ id: 'p0', text: '違う文' }, { id: 'p1', text: 'あ最大10社い' }], '最大10社', a)!.paragraphId).toBe('p1')
  })
})

const raw = (quote: string, pid = 'p0'): RawFinding => ({ quote, paragraph_id: pid, reason: 'r', regulation_name: 'n', suggestion: 's' })
const finding = (quote: string, added: string | null = null): AiFinding => ({
  key: findingKey(quote, 'p0'), quote, paragraphId: 'p0', reason: '', regulationName: '', suggestion: '',
  decision: 'adopt', editedText: '', addedCommentId: added,
})

describe('重複の判定', () => {
  it('同じ指摘が2回来たら重複', () => {
    expect(dedupeFindings([raw('必ず最安')], [finding('必ず最安')], [])).toHaveLength(0)
    expect(dedupeFindings([raw('必ず最安'), raw('必ず 最安')], [], [])).toHaveLength(1)
  })
  it('追加済みコメントの aiKey とも重複', () => {
    const c = mk('c1', 'T', { source: 'ai', aiKey: findingKey('必ず最安', 'p0') })
    expect(dedupeFindings([raw('必ず最安')], [], [c])).toHaveLength(0)
  })
  it('追加済みを削除したあとに再び来ても、二重には並ばず未追加の項目に戻る', () => {
    let fs = [finding('必ず最安', 'c1')]
    fs = releaseFindings(fs, 'c1')
    expect(fs[0].addedCommentId).toBeNull()
    expect(dedupeFindings([raw('必ず最安')], fs, [])).toHaveLength(0)
    expect(fs).toHaveLength(1)
  })
})

describe('状態の遷移', () => {
  it('手動：open ⇄ done', () => {
    const c = toggleManual(mk('a', 'T'))
    expect(c.status).toBe('done')
    expect(toggleManual(c).status).toBe('open')
  })
  it('done はAI確認で上書きされない', () => {
    const done = toggleManual(mk('a', 'T'))
    expect(applyFixCheck(done, { commentId: 'a', fixed: false, reason: 'x' }).status).toBe('done')
  })
  it('open は done / reopen へ', () => {
    expect(applyFixCheck(mk('a', 'T'), { commentId: 'a', fixed: true, reason: 'ok' }).status).toBe('done')
    expect(applyFixCheck(mk('a', 'T'), { commentId: 'a', fixed: false, reason: 'ng' }).status).toBe('reopen')
  })
})

describe('AIの指摘の検証', () => {
  it('本文に無い quote は捨てる（件数をログに残す）', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const ps = [{ id: 'p0', text: '必ず最安の業者が見つかります' }]
    const { valid, dropped } = validateFindings([raw('必ず最安'), raw('存在しない文言'), raw('')], ps)
    expect(valid.map(v => v.quote)).toEqual(['必ず最安'])
    expect(dropped).toBe(2)
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
  it('段落IDが誤りで、別の段落に完全一致があれば段落IDを補正、段落IDが存在し本文に無ければ捨てる', () => {
    const ps = [{ id: 'p0', text: 'あ' }, { id: 'p1', text: '必ず最安' }]
    expect(validateFindings([raw('必ず最安', 'pX')], ps).valid[0].paragraph_id).toBe('p1')
    expect(validateFindings([raw('必ず最安', 'p0')], ps).valid).toHaveLength(0)
  })
})

describe('無害化と許可ドメイン', () => {
  it('スクリプト・イベント属性・iframe・form を除く', () => {
    const { html } = htmlToSnapshotParts('<p onclick="x()">a<script>alert(1)</script><iframe src="https://e.test"></iframe></p><form action="https://e.test"><p>b</p></form><a href="javascript:alert(1)">c</a>')
    expect(html).not.toMatch(/script|onclick|iframe|<form|javascript:/i)
  })
  it('葉のブロックに data-pid を付ける', () => {
    const { paragraphs, html } = htmlToSnapshotParts(BEFORE_HTML)
    expect(paragraphs.length).toBeGreaterThan(5)
    expect(html).toContain('data-pid="p0"')
    expect(paragraphs.some(p => p.text.includes('78.0%'))).toBe(true)
  })
  it('許可ドメイン以外・内部アドレスを拒否', () => {
    const allow = ['halesee-hikkoshi.jp']
    expect(checkArticleUrl('https://halesee-hikkoshi.jp/howto/x', allow).ok).toBe(true)
    expect(checkArticleUrl('https://www.halesee-hikkoshi.jp/x', allow).ok).toBe(true)
    for (const u of ['https://evil.test/', 'http://127.0.0.1/', 'http://localhost/', 'https://halesee-hikkoshi.jp.evil.test/', 'file:///etc/passwd', 'http://[::1]/', 'https://u:p@halesee-hikkoshi.jp/', 'abc'])
      expect(checkArticleUrl(u, allow).ok).toBe(false)
  })
})

describe('比較', () => {
  const b = htmlToSnapshotParts(BEFORE_HTML).paragraphs
  const a = htmlToSnapshotParts(AFTER_HTML).paragraphs
  it('修正前後の段落が対応づく', () => {
    const m = mapParagraphs(b, a)
    const survey = b.find(p => p.text.includes('78.0%'))!
    expect(a.find(p => p.id === m.get(survey.id))!.text).toContain('78.0%')
    const last = b.find(p => p.text.includes('No.1'))!
    expect(a.find(p => p.id === m.get(last.id))!.text).toContain('比較サイトです')
  })
  it('差分範囲は追加・変更部分を指す', () => {
    const bt = b.find(p => p.text.includes('78.0%'))!.text
    const at = a.find(p => p.text.includes('78.0%'))!.text
    const r = diffRanges(bt, at)
    expect(r.length).toBeGreaterThan(0)
    expect(at.slice(r[r.length - 1].start, r[r.length - 1].end)).toContain('HALESEE引越し見積もり調べ')
  })
})

describe('AIの応答の読み取り', () => {
  it('コードブロックや前置きが付いたJSONテキストも読める', async () => {
    const { runArticleCheck } = await import('../ai')
    const ps = [{ id: 'p0', text: '必ず最安の業者が見つかります' }]
    const text = '結果です。\n```json\n{"findings":[{"quote":"必ず最安","paragraph_id":"p0","regulation_name":"最安表現","reason":"根拠が必要です","suggestion":""}]}\n```'
    const r = await runArticleCheck({ client: { call: async () => text }, regulations: 'x', paragraphs: ps, existing: [], comments: [] })
    expect(r.findings).toHaveLength(1)
    expect(r.findings[0].quote).toBe('必ず最安')
  })
})

describe('本文の取り出し', () => {
  const page = `<html><body>
    <header class="c-header-default"><a href="/">ロゴ</a> お問合せ</header>
    <nav class="c-drawer-navigation"><ul><li>メニュー1</li></ul></nav>
    <main id="main"><nav class="c-breadcrumb">ホーム &gt; 記事</nav>
      <article id="post-1"><header class="c-contents-header"><h1>記事のタイトル</h1><p>公開日：2026.10.01</p></header>
        <div class="c-contents-body"><div id="ez-toc-container"><p class="ez-toc-title">目次</p><a class="ez-toc-toggle">Toggle</a></div><h2>見出し</h2><p>本文の段落です。</p><ul><li>項目A</li></ul>
          <table><tr><th>社数</th><td>3社</td></tr></table></div>
        <aside class="c-author-info"><p>筆者情報</p></aside>
        <nav class="c-post-navigation"><a href="/p">次の記事</a></nav>
        <section class="c-related-posts"><article id="post-2" class="c-related-posts__item"><h3>関連記事のタイトル</h3></article></section>
      </article>
    </main>
    <aside><div class="c-popular-posts">人気記事</div></aside>
    <footer>フッター</footer></body></html>`
  it('本文だけを残し、メニュー・著者・前後の記事・関連記事・フッターを除く', () => {
    const { paragraphs } = htmlToSnapshotParts(page)
    const all = paragraphs.map(p => p.text).join('|')
    for (const keep of ['記事のタイトル', '見出し', '本文の段落です。', '項目A', '3社']) expect(all).toContain(keep)
    for (const drop of ['ロゴ', 'メニュー1', 'ホーム', '筆者情報', '次の記事', '関連記事のタイトル', '人気記事', 'フッター', '目次', 'Toggle']) expect(all).not.toContain(drop)
  })
  it('article が無いページは全体をそのまま使う', () => {
    const html = '<body><p>本文だけ</p></body>'
    expect(extractArticleHtml(html)).toBe(html)
  })
})

describe('リンクのクラス', () => {
  it('リンクのクラスは残し、href と rel は安全な形にする', () => {
    const { html } = htmlToSnapshotParts('<p><a class="btn" href="javascript:alert(1)" onclick="x()">A</a><a class="btn" href="/x">B</a></p>', 'https://halesee-hikkoshi.jp/a/')
    expect(html).toContain('class="btn"')
    expect(html).toContain('href="https://halesee-hikkoshi.jp/x"')
    expect(html).not.toMatch(/javascript:|onclick/)
  })
})

describe('記事に埋め込まれたCSS', () => {
  const css = `/* c */ .promo { padding: 8px; background: url(https://evil.test/x.png); color: red }
    .promo__title, .other { font-size: 20px }
    @media (max-width: 600px) { .promo { padding: 4px } body { margin: 0 } }
    @import url(https://evil.test/a.css);
    body { background: black } .article-view .x { color: blue } .unknown { color: red }
    .promo::before { content: "x"; behavior: url(x) }`
  const html = '<div class="promo"><p class="promo__title">T</p></div>'
  it('本文にあるクラスだけを、.article-view の下に限定して残す。外部への通信は除く', () => {
    const out = scopeArticleCss(css, html)
    expect(out).toContain('.article-view .promo{padding: 8px;color: red}')
    expect(out).toContain('.article-view .promo__title{font-size: 20px}')
    expect(out).toContain('@media (max-width: 600px){.article-view .promo{padding: 4px}}')
    expect(out).toContain('.article-view .promo::before{content: "x"}')
    expect(out).not.toMatch(/url\(|@import|body|unknown|evil/)
  })
  it('スナップショットでは先頭に <style> が付き、段落には影響しない', () => {
    const page = `<main><article><div class="promo"><p>無料</p></div><style>.promo{color:red}</style></article></main>`
    const { html: h, paragraphs } = htmlToSnapshotParts(page)
    expect(h.startsWith('<style data-article-css>.article-view .promo{color:red}</style>')).toBe(true)
    expect(paragraphs.map(p => p.text)).toEqual(['無料'])
  })
})

describe('出力が途中で切れたJSON', () => {
  it('完全な指摘だけを使い、切れた最後の1件は捨てる', async () => {
    const { runArticleCheck, salvageArray } = await import('../ai')
    const ps = [{ id: 'p0', text: '必ず最安の業者が見つかります。No.1の満足度です。' }]
    const text = '{"findings":[{"quote":"必ず最安","paragraph_id":"p0","regulation_name":"a","reason":"x}にも括弧","suggestion":""},{"quote":"No.1","paragraph_id":"p0","regulation_name":"b","reason":"y","suggestion":""},{"quote":"途中で切'
    expect(salvageArray(text, 'findings')).toHaveLength(2)
    const r = await runArticleCheck({ client: { call: async () => text }, regulations: 'x', paragraphs: ps, existing: [], comments: [] })
    expect(r.findings.map(f => f.quote)).toEqual(['必ず最安', 'No.1'])
  })
  it('1件も取れなければ失敗（詳細つき）', async () => {
    const { runArticleCheck } = await import('../ai')
    await expect(runArticleCheck({ client: { call: async () => '{"findings":[{"quote":"途中' }, regulations: 'x', paragraphs: [], existing: [], comments: [] })).rejects.toThrow(/invalid json/)
  })
})

describe('自社以外の記述は指摘しない', () => {
  it('他社・口コミの指摘は除き、自社と一般の指摘は残す。プロンプトに自社名が入る', async () => {
    const { runArticleCheck } = await import('../ai')
    const { buildSystemPrompt } = await import('../prompt')
    const { BRANDS } = await import('../regulations')
    const ps = [{ id: 'p0', text: '当社は必ず最安です。他社は電話なしです。口コミ4.9点。誤字あおの' }]
    const f = (quote: string, subject?: string) => ({ quote, paragraph_id: 'p0', regulation_name: 'a', reason: 'x', suggestion: '', subject })
    const text = JSON.stringify({ findings: [f('必ず最安', 'own'), f('電話なし', 'other'), f('4.9点', 'review'), f('あおの', 'neutral')] })
    const r = await runArticleCheck({ client: { call: async () => text }, regulations: 'x', paragraphs: ps, existing: [], comments: [], brand: BRANDS.moving })
    expect(r.findings.map(x => x.quote)).toEqual(['必ず最安', 'あおの'])
    expect(buildSystemPrompt('x', BRANDS.moving)).toContain('ハレシー引越し見積もり')
  })
})
