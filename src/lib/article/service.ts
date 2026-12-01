import { buildAnchor, locateSegments } from './anchor'
import { AiAbortError, AiParseError, AiTimeoutError, AI_FAILED_MESSAGE, runArticleCheck, runFixCheck, type AiClient } from './ai'
import { mapParagraphs } from './compare'
import { fetchArticleHtml } from './fetch-article'
import { BRANDS, getRegulations, RegulationError } from './regulations'
import { htmlToSnapshotParts } from './sanitize'
import type { ArticleStore } from './store'
import { applyFixCheck, toggleManual } from './transitions'
import type { AiFinding, AiRun, Comment, RegulationKind, Region, Review, Snapshot } from './types'

export type Deps = {
  store: ArticleStore
  ai: () => AiClient
  getHtml?: (url: string) => Promise<{ html: string; finalUrl: string }>
  getRegs?: (kind: RegulationKind) => Promise<string>
  now?: () => string
  id?: () => string
}
const nowOf = (d: Deps) => (d.now ?? (() => new Date().toISOString()))()
const idOf = (d: Deps) => (d.id ?? (() => crypto.randomUUID()))()

export async function createReview(d: Deps, p: { url: string; regulation: RegulationKind; user: string }): Promise<Review> {
  const { html, finalUrl } = await (d.getHtml ?? (u => fetchArticleHtml(u)))(p.url)
  const parts = htmlToSnapshotParts(html, finalUrl)
  const at = nowOf(d)
  const review: Review = { id: idOf(d), url: finalUrl, regulation: p.regulation, createdBy: p.user, createdAt: at }
  const first: Snapshot = { id: idOf(d), reviewId: review.id, kind: 'first', fetchedAt: at, ...parts }
  await d.store.createReview(review, first)
  return review
}

/** 画面に出す短い原因。キーや内部情報を含めないよう、種類とメッセージの先頭だけにする。 */
export function failureDetail(e: unknown): string {
  const kind = e instanceof AiTimeoutError ? 'タイムアウト'
    : e instanceof AiParseError ? 'AIの応答を読み取れませんでした'
    : 'AI呼び出しのエラー'
  const raw = e instanceof Error ? e.message : String(e)
  const status = (e as { status?: number })?.status
  const msg = raw.replace(/(sk-ant-|eyJ)[\w-]+/g, '***').replace(/\s+/g, ' ').slice(0, 160)
  return `（詳細：${kind}${status ? ` / HTTP ${status}` : ''} / ${msg}）`
}

export class ServiceError extends Error {
  constructor(message: string, public status = 400) { super(message) }
}

/** 指摘箇所は、段落をまたいでも選べる（段落ごとの範囲を先頭から順に受け取る）。 */
export async function addHumanComment(d: Deps, p: {
  reviewId: string; user: string; text: string
  /** 四角形で囲んだ範囲にかかる段落（先頭から順）。文章にかからない場合は、いちばん近い段落 */
  segments: { paragraphId: string; start: number; end: number }[]
  /** 四角形の位置。あれば四角形の指摘、無ければ文字の範囲の指摘（旧形式） */
  region?: Region
}): Promise<Comment> {
  const text = p.text.trim()
  if (!text) throw new ServiceError('指摘内容を入力してください')
  const { first } = await d.store.getSnapshots(p.reviewId)
  // スクショ上の四角形は本文の段落に紐づかない。先頭の段落を便宜上の基準にする
  if (p.region?.shot && first?.paragraphs.length) p = { ...p, segments: [{ paragraphId: first.paragraphs[0].id, start: 0, end: 1 }], region: { ...p.region, paragraphId: first.paragraphs[0].id } }
  if (!p.segments.length) throw new ServiceError('指摘箇所を選んでください')
  const segs: { paragraphId: string; start: number; end: number; text: string }[] = []
  for (const s of p.segments) {
    const para = first?.paragraphs.find(x => x.id === s.paragraphId)
    if (!para) throw new ServiceError('指摘箇所が記事の本文と一致しません')
    // 四角形の指摘は、かかった段落の全文を記録する（範囲は無視）
    const [st, en] = p.region ? [0, para.text.length] : [s.start, s.end]
    if (!(st >= 0 && en > st && en <= para.text.length)) throw new ServiceError('指摘箇所が記事の本文と一致しません')
    segs.push({ paragraphId: para.id, start: st, end: en, text: para.text.slice(st, en) })
  }
  const para0 = first!.paragraphs.find(x => x.id === segs[0].paragraphId)!
  let quote = segs.map(s => s.text.trim()).filter(Boolean).join('\n')
  const anchor = buildAnchor(para0.id, para0.text, segs[0].start, segs[0].text)
  if (p.region) {
    const r = p.region
    const ok = [r.x, r.w, r.dy, r.h].every(Number.isFinite) && r.w > 0 && r.h > 0 && r.x > -0.01 && r.x + r.w < 1.02
    if (!ok || !first!.paragraphs.some(x => x.id === r.paragraphId)) throw new ServiceError('指摘箇所が記事の本文と一致しません')
    anchor.region = { paragraphId: r.paragraphId, x: r.x, w: r.w, dy: r.dy, h: r.h, ...(r.shot ? { shot: true as const } : {}) }
    if (!r.shot) anchor.segments = segs
    // 文章にかかった場合は、その先頭だけを「指摘した文字列」として見せる。画像などでは「範囲指定」
    quote = r.shot ? '（範囲指定）' : quote ? (quote.length > 120 ? `${quote.slice(0, 120)}…` : quote) : '（範囲指定）'
  } else if (segs.length > 1) anchor.segments = segs
  const c: Comment = {
    id: idOf(d), reviewId: p.reviewId, source: 'human', text, quote,
    anchor, status: 'open', createdBy: p.user, createdAt: nowOf(d),
  }
  await d.store.addComment(c)
  return c
}

export async function toggleDone(d: Deps, id: string, reviewId: string): Promise<Comment> {
  const c = (await d.store.listComments(reviewId)).find(x => x.id === id)
  if (!c) throw new ServiceError('コメントが見つかりません', 404)
  const next = toggleManual(c)
  return (await d.store.updateComment(id, { status: next.status, manualDone: next.manualDone }))!
}

/* ───────── AI判定 ───────── */

export async function startRun(d: Deps, reviewId: string): Promise<AiRun> {
  const latest = await d.store.getLatestRun(reviewId)
  if (latest?.status === 'running') return latest
  const run: AiRun = { id: idOf(d), reviewId, status: 'running', progress: 4, stage: 0, findings: latest?.findings ?? [], droppedCount: 0, createdAt: nowOf(d) }
  await d.store.saveRun(run)
  return run
}

const cancelled = new Set<string>()
const controllers = new Map<string, AbortController>()
export async function cancelRun(d: Deps, runId: string) {
  cancelled.add(runId); controllers.get(runId)?.abort()
  const run = await d.store.getRun(runId)
  if (run && run.status === 'running') await d.store.saveRun({ ...run, status: 'cancelled' })
}

/** 進行は保存し、画面側はポーリングで読む。完了時は新しい指摘を既存の一覧の後ろに足す。 */
export async function executeRun(d: Deps, runId: string, opts: { timeoutMs?: number } = {}): Promise<AiRun> {
  const run = (await d.store.getRun(runId))!
  const prevFindings = run.findings
  const ctrl = new AbortController()
  controllers.set(runId, ctrl)
  const save = async (patch: Partial<AiRun>) => {
    // 別インスタンスから中止された場合（保存済みの状態が cancelled）も検知する
    const cur = await d.store.getRun(runId)
    if (cur?.status === 'cancelled') throw new AiAbortError('cancelled')
    await d.store.saveRun(Object.assign(run, patch))
  }
  let ticker: ReturnType<typeof setInterval> | undefined
  try {
    const { first } = await d.store.getSnapshots(run.reviewId)
    const review = (await d.store.getReview(run.reviewId))!
    if (!first) throw new ServiceError('記事が見つかりません', 404)
    await save({ progress: 12, stage: 0 })
    const regs = await (d.getRegs ?? (k => getRegulations(k)))(review.regulation)
    await save({ progress: 30, stage: 1 })
    // 実際の進行は取得できないので、AI呼び出し中は 85% までなだらかに進める
    ticker = setInterval(() => { if (run.progress < 85 && run.status === 'running') void save({ progress: run.progress + 3 }).catch(() => {}) }, 1500)
    const comments = await d.store.listComments(run.reviewId)
    const result = await runArticleCheck({
      client: d.ai(), regulations: regs, brand: BRANDS[review.regulation], paragraphs: first.paragraphs,
      existing: prevFindings, comments, signal: ctrl.signal, timeoutMs: opts.timeoutMs,
    })
    clearInterval(ticker)
    await save({ progress: 90, stage: 2 })
    await save({ findings: [...prevFindings, ...result.findings], droppedCount: result.droppedCount, progress: 100, status: 'done' })
    if (result.droppedCount) console.warn(`[article-ai] run ${runId}: dropped=${result.droppedCount}`)
    return run
  } catch (e) {
    if (ticker) clearInterval(ticker)
    const status = e instanceof AiAbortError || cancelled.has(runId) ? 'cancelled' : 'failed'
    const error = status === 'cancelled' ? undefined
      : e instanceof RegulationError ? e.message
      : e instanceof ServiceError ? e.message : `${AI_FAILED_MESSAGE}\n${failureDetail(e)}`
    if (status === 'failed') console.error('[article-ai] failed', e)
    run.status = status; run.error = error; run.findings = prevFindings
    await d.store.saveRun(run)
    return run
  } finally {
    controllers.delete(runId); cancelled.delete(runId)
  }
}

/** 採用した指摘を修正コメントに追加。編集後の内容がコメントになる。追加済み・不採用は対象外。 */
export async function addAdopted(d: Deps, p: {
  reviewId: string; runId: string; user: string
  edits: { key: string; decision: 'adopt' | 'reject'; editedText: string }[]
}): Promise<{ added: Comment[]; run: AiRun }> {
  const run = await d.store.getRun(p.runId)
  if (!run || run.reviewId !== p.reviewId) throw new ServiceError('AI判定の結果が見つかりません', 404)
  const { first } = await d.store.getSnapshots(p.reviewId)
  const existing = await d.store.listComments(p.reviewId)
  const added: Comment[] = []
  const baseTime = Date.now()
  const findings: AiFinding[] = []
  for (const f of run.findings) {
    const e = p.edits.find(x => x.key === f.key)
    let next: AiFinding = e ? { ...f, decision: e.decision, editedText: f.addedCommentId ? f.editedText : (e.editedText ?? f.editedText) } : f
    const stillThere = next.addedCommentId && existing.some(c => c.id === next.addedCommentId)
    if (next.addedCommentId && !stillThere) next = { ...next, addedCommentId: null }
    if (next.decision === 'adopt' && !next.addedCommentId && e) {
      const text = next.editedText.trim()
      const para = first?.paragraphs.find(x => x.id === next.paragraphId)
      const start = para ? para.text.indexOf(next.quote) : -1
      if (text && para && start >= 0) {
        const c: Comment = {
          id: idOf(d), reviewId: p.reviewId, source: 'ai', text, quote: next.quote,
          anchor: buildAnchor(para.id, para.text, start, next.quote), status: 'open', createdBy: 'AI判定',
          createdAt: new Date(baseTime + added.length).toISOString(),
          aiKey: next.key, regulationName: next.regulationName, suggestion: next.suggestion,
        }
        await d.store.addComment(c)
        added.push(c)
        next = { ...next, addedCommentId: c.id }
      }
    }
    findings.push(next)
  }
  run.findings = findings
  await d.store.saveRun(run)
  return { added, run }
}

/* ───────── 修正前後の比較 ───────── */

export async function refetch(d: Deps, reviewId: string): Promise<Snapshot> {
  const review = await d.store.getReview(reviewId)
  if (!review) throw new ServiceError('レビューが見つかりません', 404)
  const { html, finalUrl } = await (d.getHtml ?? (u => fetchArticleHtml(u)))(review.url)
  const snap: Snapshot = { id: idOf(d), reviewId, kind: 'refetch', fetchedAt: nowOf(d), ...htmlToSnapshotParts(html, finalUrl) }
  await d.store.addRefetch(snap)
  return snap
}

/** 修正前の指摘位置に対応する、修正後の段落ID。位置を特定できなければ null。 */
export function afterParagraphFor(c: Comment, before: Snapshot, after: Snapshot): string | null {
  const loc = locateSegments(before.paragraphs, c.quote, c.anchor)?.[0]
  const pid = loc?.paragraphId ?? c.anchor.paragraphId
  return mapParagraphs(before.paragraphs, after.paragraphs).get(pid) ?? null
}

export async function checkFixes(d: Deps, reviewId: string, opts: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<Comment[]> {
  const { first, latestRefetch } = await d.store.getSnapshots(reviewId)
  if (!first || !latestRefetch) throw new ServiceError('先に「再取得」を行ってください')
  const comments = await d.store.listComments(reviewId)
  const targets = comments.filter(c => c.status !== 'done').map(c => {
    const segs = locateSegments(first.paragraphs, c.quote, c.anchor) ?? [{ paragraphId: c.anchor.paragraphId, start: 0, end: 0 }]
    const beforeText = segs.map(s => first.paragraphs.find(p => p.id === s.paragraphId)?.text ?? '').join('\n') || c.quote
    const pmapAll = mapParagraphs(first.paragraphs, latestRefetch.paragraphs)
    const apids = [...new Set(segs.map(s => pmapAll.get(s.paragraphId)).filter((x): x is string => !!x))]
    const afterText = apids.length
      ? apids.map(id => latestRefetch.paragraphs.find(p => p.id === id)?.text ?? '').join('\n')
      : latestRefetch.paragraphs.map(p => p.text).join('\n')
    return { commentId: c.id, text: c.text, quote: c.quote, beforeText, afterText }
  })
  const results = await runFixCheck({ client: d.ai(), targets, signal: opts.signal, timeoutMs: opts.timeoutMs })
  await d.store.addFixChecks(reviewId, results)
  for (const r of results) {
    const c = comments.find(x => x.id === r.commentId)!
    const next = applyFixCheck(c, r)
    await d.store.updateComment(c.id, { status: next.status, fixReason: next.fixReason })
  }
  return d.store.listComments(reviewId)
}
