import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MemoryStore } from '../store'
import {
  addAdopted, addHumanComment, cancelRun, checkFixes, createReview, executeRun, refetch, startRun, toggleDone, type Deps,
} from '../service'
import type { AiClient } from '../ai'
import { numberComments } from '../numbering'
import { AFTER_HTML, AI_FINDINGS, BEFORE_HTML, HUMAN_COMMENTS } from '../fixture'
import { AI_FAILED_MESSAGE } from '../ai'
import { scriptedAi } from '../mock-ai'

// 時間が進むHTML（記事は取得のたびに差し替えられる）
let html = BEFORE_HTML
let tick = 0
const mkDeps = (ai: AiClient): Deps & { store: MemoryStore } => {
  const store = new MemoryStore()
  return {
    store, ai: () => ai,
    getHtml: async () => ({ html, finalUrl: 'https://halesee-hikkoshi.jp/howto/closet-mitsumori' }),
    getRegs: async () => '【No.1】テスト基準',
    now: () => new Date(Date.UTC(2026, 10, 30, 8, 0, tick++)).toISOString(),
  }
}

const scripted = (ref: { get: () => { id: string; text: string }[] }): AiClient => scriptedAi(ref.get)

let deps: ReturnType<typeof mkDeps>
let reviewId: string
const paragraphs = () => deps.store.snapshots[0].paragraphs

async function setup(ai?: AiClient) {
  html = BEFORE_HTML; tick = 0
  deps = mkDeps(ai ?? scripted({ get: () => deps.store.snapshots[0].paragraphs }))
  const r = await createReview(deps, { url: 'https://halesee-hikkoshi.jp/howto/closet-mitsumori', regulation: 'moving', user: 'aokita' })
  reviewId = r.id
  for (const h of HUMAN_COMMENTS) {
    const para = paragraphs().find(p => p.text.includes(h.quote))!
    const st = para.text.indexOf(h.quote)
    await addHumanComment(deps, { reviewId, user: 'aokita', text: h.text, segments: [{ paragraphId: para.id, start: st, end: st + h.quote.length }] })
  }
}
const nums = async () => {
  const cs = await deps.store.listComments(reviewId)
  const n = numberComments(cs)
  return cs.map(c => ({ n: n.get(c.id)!, q: c.quote, s: c.status, src: c.source })).sort((a, b) => a.n - b.n)
}

describe('固定データ（md 5-3）の通し', () => {
  beforeEach(() => setup())

  it('人コメント2件 → AI判定3件 → 追加（番号3,4,5）', async () => {
    const run = await startRun(deps, reviewId)
    await executeRun(deps, run.id)
    const done = (await deps.store.getRun(run.id))!
    expect(done.status).toBe('done')
    expect(done.progress).toBe(100)
    expect(done.findings).toHaveLength(3)
    const { added } = await addAdopted(deps, { reviewId, runId: run.id, user: 'aokita', edits: done.findings.map(f => ({ key: f.key, decision: 'adopt' as const, editedText: f.editedText })) })
    expect(added).toHaveLength(3)
    expect((await nums()).map(x => [x.n, x.q])).toEqual([[1, '78.0%'], [2, '最大10社'], [3, '必ずと言っていいほど見られます'], [4, '必ず最安の業者が見つかります'], [5, 'No.1の満足度']])
  })

  it('不採用は追加されず、編集後の内容がコメントになる。追加済みは再追加されない', async () => {
    const run = await startRun(deps, reviewId); await executeRun(deps, run.id)
    const fs = (await deps.store.getRun(run.id))!.findings
    const r1 = await addAdopted(deps, { reviewId, runId: run.id, user: 'aokita', edits: [
      { key: fs[0].key, decision: 'adopt', editedText: '編集後の指摘' }, { key: fs[1].key, decision: 'reject', editedText: fs[1].editedText }, { key: fs[2].key, decision: 'adopt', editedText: fs[2].editedText },
    ] })
    expect(r1.added.map(c => c.text)[0]).toBe('編集後の指摘')
    expect(r1.added).toHaveLength(2)
    const r2 = await addAdopted(deps, { reviewId, runId: run.id, user: 'aokita', edits: fs.map(f => ({ key: f.key, decision: 'adopt' as const, editedText: 'もう一度' })) })
    expect(r2.added.map(c => c.quote)).toEqual(['必ず最安の業者が見つかります']) // 追加済み2件は対象外
    expect((await deps.store.listComments(reviewId)).filter(c => c.text === 'もう一度')).toHaveLength(1)
  })

  it('2回目のAI判定は新しい指摘が無い（前回の結果をそのまま保持）', async () => {
    const r1 = await startRun(deps, reviewId); await executeRun(deps, r1.id)
    const fs1 = (await deps.store.getRun(r1.id))!.findings
    await addAdopted(deps, { reviewId, runId: r1.id, user: 'aokita', edits: fs1.map(f => ({ key: f.key, decision: 'adopt' as const, editedText: f.editedText })) })
    const r2 = await startRun(deps, reviewId); await executeRun(deps, r2.id)
    const run2 = (await deps.store.getRun(r2.id))!
    expect(run2.findings).toHaveLength(3) // 増えていない
    expect(run2.findings.every(f => f.addedCommentId)).toBe(true)
  })

  it('追加したコメントを削除すると、その指摘は未追加に戻り、番号は振り直される', async () => {
    const run = await startRun(deps, reviewId); await executeRun(deps, run.id)
    const fs = (await deps.store.getRun(run.id))!.findings
    const { added } = await addAdopted(deps, { reviewId, runId: run.id, user: 'aokita', edits: fs.map(f => ({ key: f.key, decision: 'adopt' as const, editedText: f.editedText })) })
    await deps.store.deleteComment(reviewId, added[0].id)
    expect((await deps.store.getRun(run.id))!.findings[0].addedCommentId).toBeNull()
    expect((await nums()).map(x => x.n)).toEqual([1, 2, 3, 4])
    // 再判定しても二重に並ばない
    const r2 = await startRun(deps, reviewId); await executeRun(deps, r2.id)
    expect((await deps.store.getRun(r2.id))!.findings).toHaveLength(3)
  })

  it('再取得 → AIで修正を確認：修正済み 4/5、再指摘 1（3番）', async () => {
    const run = await startRun(deps, reviewId); await executeRun(deps, run.id)
    const fs = (await deps.store.getRun(run.id))!.findings
    await addAdopted(deps, { reviewId, runId: run.id, user: 'aokita', edits: fs.map(f => ({ key: f.key, decision: 'adopt' as const, editedText: f.editedText })) })
    const before = deps.store.snapshots.length
    html = AFTER_HTML
    const snap = await refetch(deps, reviewId)
    expect(snap.kind).toBe('refetch')
    expect(deps.store.snapshots.length).toBe(before + 1)
    // 初回スナップショットは更新されない
    expect((await deps.store.getSnapshots(reviewId)).first!.html).toContain('必ず最安')
    await checkFixes(deps, reviewId)
    const res = await nums()
    expect(res.filter(r => r.s === 'done').map(r => r.n)).toEqual([1, 2, 4, 5])
    expect(res.filter(r => r.s === 'reopen').map(r => r.n)).toEqual([3])
  })

  it('手動で修正済みにしたコメントは、AI確認で上書きされない', async () => {
    const cs = await deps.store.listComments(reviewId)
    const target = cs.find(c => c.quote === '78.0%')!
    await toggleDone(deps, target.id, reviewId)
    html = BEFORE_HTML // 修正されていない記事
    await refetch(deps, reviewId)
    await checkFixes(deps, reviewId)
    const after = (await deps.store.listComments(reviewId)).find(c => c.id === target.id)!
    expect(after.status).toBe('done')
    expect(after.manualDone).toBe(true)
    expect((await deps.store.listComments(reviewId)).find(c => c.quote === '最大10社')!.status).toBe('reopen')
  })
})

describe('四角形の指摘', () => {
  beforeEach(() => setup())
  it('かかった段落の全文を記録し、位置の特定は段落の範囲で行う', async () => {
    const ps = paragraphs()
    const i = ps.findIndex(p => p.text.includes('78.0%'))
    const region = { paragraphId: ps[i].id, x: 0.1, w: 0.5, dy: -4, h: 60 }
    const c = await addHumanComment(deps, { reviewId, user: 'aokita', text: '四角で囲みました', region, segments: [{ paragraphId: ps[i].id, start: 3, end: 5 }, { paragraphId: ps[i + 1].id, start: 0, end: 1 }] })
    expect(c.anchor.region).toEqual(region)
    // 範囲は無視して全文
    expect(c.anchor.segments!.map(s => s.text)).toEqual([ps[i].text, ps[i + 1].text])
    const { locateSegments } = await import('../anchor')
    expect(locateSegments(ps, c.quote, c.anchor)!.map(l => l.paragraphId)).toEqual([ps[i].id, ps[i + 1].id])
    // 本文が変わっても、段落が残っていれば四角形の指摘は位置を特定できる（探し直し）
    const changed = ps.map(p => (p.id === ps[i].id ? { ...p, text: p.text + '※追記' } : p))
    expect(locateSegments(changed, c.quote, c.anchor)).not.toBeNull()
  })
  it('文章にかからない（画像など）ときは「範囲指定」になる', async () => {
    const ps = paragraphs()
    const c = await addHumanComment(deps, { reviewId, user: 'a', text: '画像の指摘', region: { paragraphId: ps[0].id, x: 0, w: 1, dy: 20, h: 100 }, segments: [{ paragraphId: ps[0].id, start: 0, end: 0 }] })
    expect(c.anchor.segments![0].text).toBe(ps[0].text)
    expect(c.quote.length).toBeGreaterThan(0)
  })
  it('不正な四角形は拒否する', async () => {
    const ps = paragraphs()
    const seg = [{ paragraphId: ps[0].id, start: 0, end: 1 }]
    for (const region of [{ paragraphId: ps[0].id, x: 0, w: 0, dy: 0, h: 10 }, { paragraphId: ps[0].id, x: 0, w: 0.5, dy: 0, h: 0 }, { paragraphId: 'zzz', x: 0, w: 0.5, dy: 0, h: 10 }, { paragraphId: ps[0].id, x: 0.8, w: 0.9, dy: 0, h: 10 }, { paragraphId: ps[0].id, x: NaN, w: 0.5, dy: 0, h: 10 }])
      await expect(addHumanComment(deps, { reviewId, user: 'a', text: 'x', segments: seg, region })).rejects.toThrow()
  })
})

describe('段落をまたぐ指摘', () => {
  beforeEach(() => setup())
  it('複数の段落にまたがる範囲を1つのコメントとして保存し、位置を特定できる', async () => {
    const ps = paragraphs()
    const i = ps.findIndex(p => p.text.includes('見られたくないときの対処法') && p.text.length < 20)
    const segs = [
      { paragraphId: ps[i].id, start: 0, end: ps[i].text.length },
      { paragraphId: ps[i + 1].id, start: 0, end: 8 },
    ]
    const c = await addHumanComment(deps, { reviewId, user: 'aokita', text: 'まとめて確認してください', segments: segs })
    expect(c.anchor.segments).toHaveLength(2)
    expect(c.quote).toBe(`${ps[i].text}\n${ps[i + 1].text.slice(0, 8)}`)
    const { locateSegments } = await import('../anchor')
    expect(locateSegments(ps, c.quote, c.anchor)!.map(l => l.paragraphId)).toEqual([ps[i].id, ps[i + 1].id])
    // 本文が変わって片方が見つからなければ、位置を特定できない（番号は消えない）
    const changed = ps.map(p => (p.id === ps[i + 1].id ? { ...p, text: '全く違う文' } : p))
    expect(locateSegments(changed, c.quote, c.anchor)).toBeNull()
    expect((await deps.store.listComments(reviewId)).length).toBe(3)
  })
  it('範囲が段落の本文からはみ出す場合は拒否する', async () => {
    const p0 = paragraphs()[0]
    await expect(addHumanComment(deps, { reviewId, user: 'a', text: 'x', segments: [{ paragraphId: p0.id, start: 0, end: p0.text.length + 5 }] })).rejects.toThrow()
    await expect(addHumanComment(deps, { reviewId, user: 'a', text: 'x', segments: [] })).rejects.toThrow()
  })
})

describe('AI呼び出しの4パターン（モック）', () => {
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); vi.spyOn(console, 'warn').mockImplementation(() => {}) })

  it('成功：本文に無い quote は捨てられ、件数が記録される', async () => {
    await setup({ call: async () => ({ findings: [
      { quote: '存在しない文', paragraph_id: 'p1', regulation_name: 'x', reason: 'x', suggestion: '' },
      { quote: '78.0%', paragraph_id: 'p4', regulation_name: 'x', reason: 'x', suggestion: '' },
    ] }) })
    const run = await startRun(deps, reviewId); await executeRun(deps, run.id)
    const r = (await deps.store.getRun(run.id))!
    expect(r.status).toBe('done'); expect(r.droppedCount).toBeGreaterThanOrEqual(1)
    expect(r.findings.every(f => paragraphs().find(p => p.id === f.paragraphId)!.text.includes(f.quote))).toBe(true)
  })

  it('不正なJSON：失敗メッセージを出し、再試行できる', async () => {
    let n = 0
    await setup({ call: async ({ toolName }) => (n++ === 0 ? { findings: 'これはJSONではない' } : { findings: [] }) })
    const run = await startRun(deps, reviewId); await executeRun(deps, run.id)
    const failed = (await deps.store.getRun(run.id))!
    expect(failed.status).toBe('failed'); expect(failed.error!.startsWith(AI_FAILED_MESSAGE)).toBe(true); expect(failed.error).toContain('AIの応答を読み取れませんでした')
    const retry = await startRun(deps, reviewId); expect(retry.id).not.toBe(run.id)
    await executeRun(deps, retry.id)
    expect((await deps.store.getRun(retry.id))!.status).toBe('done')
  })

  it('タイムアウト：失敗として扱う', async () => {
    await setup({ call: ({ signal }) => new Promise((_, rej) => signal.addEventListener('abort', () => rej(new Error('aborted')))) })
    const run = await startRun(deps, reviewId); await executeRun(deps, run.id, { timeoutMs: 30 })
    const r = (await deps.store.getRun(run.id))!
    expect(r.status).toBe('failed'); expect(r.error!.startsWith(AI_FAILED_MESSAGE)).toBe(true); expect(r.error).toContain('タイムアウト')
  })

  it('中止：cancelled になり、結果は変わらない', async () => {
    await setup({ call: ({ signal }) => new Promise((_, rej) => signal.addEventListener('abort', () => rej(new Error('aborted')))) })
    const run = await startRun(deps, reviewId)
    const p = executeRun(deps, run.id, { timeoutMs: 5000 })
    await new Promise(r => setTimeout(r, 20)); await cancelRun(deps, run.id); await p
    const r = (await deps.store.getRun(run.id))!
    expect(r.status).toBe('cancelled'); expect(r.findings).toEqual([])
  })
})

describe('失敗の詳細', () => {
  it('キーのような文字列は伏せ、HTTPステータスを出す', async () => {
    const { failureDetail } = await import('../service')
    const e = Object.assign(new Error('401 invalid x-api-key sk-ant-abc123DEF'), { status: 401 })
    const d = failureDetail(e)
    expect(d).toContain('HTTP 401')
    expect(d).not.toContain('abc123')
  })
})
