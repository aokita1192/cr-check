import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { ArticleStore } from './store'
import { releaseFindings } from './findings'
import type { AiRun, Comment, FixCheck, Review, Snapshot } from './types'

function admin(): SupabaseClient {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
  if (!key.startsWith('eyJ')) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not configured')
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, key)
}

const must = <T,>(r: { data: T; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message)
  return r.data
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const toReview = (r: any): Review => ({ id: r.id, url: r.url, regulation: r.regulation, createdBy: r.created_by, createdAt: r.created_at })
const toSnap = (r: any): Snapshot => ({ id: r.id, reviewId: r.review_id, kind: r.kind, fetchedAt: r.fetched_at, html: r.html, paragraphs: r.paragraphs })
const toComment = (r: any): Comment => ({
  id: r.id, reviewId: r.review_id, source: r.source, text: r.text, quote: r.quote, anchor: r.anchor, status: r.status,
  createdBy: r.created_by, createdAt: r.created_at, aiKey: r.ai_key ?? undefined, regulationName: r.regulation_name ?? undefined,
  suggestion: r.suggestion ?? undefined, manualDone: r.manual_done, fixReason: r.fix_reason ?? undefined,
})
const fromComment = (c: Partial<Comment>) => {
  const o: Record<string, unknown> = {}
  const m: Record<string, string> = { reviewId: 'review_id', createdBy: 'created_by', createdAt: 'created_at', aiKey: 'ai_key', regulationName: 'regulation_name', manualDone: 'manual_done', fixReason: 'fix_reason' }
  for (const [k, v] of Object.entries(c)) o[m[k] ?? k] = v
  return o
}
const toRun = (r: any): AiRun => ({
  id: r.id, reviewId: r.review_id, status: r.status, progress: r.progress, stage: r.stage, findings: r.findings,
  droppedCount: r.dropped_count, error: r.error ?? undefined, createdAt: r.created_at,
})

export class SupabaseStore implements ArticleStore {
  private db = admin()

  async createReview(review: Review, first: Snapshot) {
    must(await this.db.from('article_reviews').insert({ id: review.id, url: review.url, regulation: review.regulation, created_by: review.createdBy, created_at: review.createdAt }))
    must(await this.db.from('article_snapshots').insert({ id: first.id, review_id: first.reviewId, kind: 'first', fetched_at: first.fetchedAt, html: first.html, paragraphs: first.paragraphs }))
  }
  async getReview(id: string) {
    const r = must(await this.db.from('article_reviews').select('*').eq('id', id).maybeSingle())
    return r ? toReview(r) : null
  }
  async getSnapshots(reviewId: string) {
    const rows = must(await this.db.from('article_snapshots').select('*').eq('review_id', reviewId).order('fetched_at', { ascending: false }))
    const snaps = (rows ?? []).map(toSnap)
    return { first: snaps.find(s => s.kind === 'first') ?? null, latestRefetch: snaps.find(s => s.kind === 'refetch') ?? null }
  }
  async addRefetch(s: Snapshot) {
    must(await this.db.from('article_snapshots').insert({ id: s.id, review_id: s.reviewId, kind: 'refetch', fetched_at: s.fetchedAt, html: s.html, paragraphs: s.paragraphs }))
  }
  async listComments(reviewId: string) {
    return (must(await this.db.from('article_comments').select('*').eq('review_id', reviewId).order('created_at', { ascending: true })) ?? []).map(toComment)
  }
  async addComment(c: Comment) { must(await this.db.from('article_comments').insert(fromComment(c))) }
  async updateComment(id: string, patch: Partial<Comment>) {
    const r = must(await this.db.from('article_comments').update(fromComment(patch)).eq('id', id).select('*').maybeSingle())
    return r ? toComment(r) : null
  }
  async deleteComment(reviewId: string, id: string) {
    must(await this.db.from('article_comments').delete().eq('id', id))
    const runs = must(await this.db.from('article_ai_runs').select('*').eq('review_id', reviewId)) ?? []
    for (const r of runs) {
      const next = releaseFindings(r.findings, id)
      if (JSON.stringify(next) !== JSON.stringify(r.findings)) must(await this.db.from('article_ai_runs').update({ findings: next }).eq('id', r.id))
    }
  }
  async getLatestRun(reviewId: string) {
    const r = must(await this.db.from('article_ai_runs').select('*').eq('review_id', reviewId).order('created_at', { ascending: false }).limit(1).maybeSingle())
    return r ? toRun(r) : null
  }
  async getRun(id: string) {
    const r = must(await this.db.from('article_ai_runs').select('*').eq('id', id).maybeSingle())
    return r ? toRun(r) : null
  }
  async saveRun(run: AiRun) {
    must(await this.db.from('article_ai_runs').upsert({
      id: run.id, review_id: run.reviewId, status: run.status, progress: run.progress, stage: run.stage,
      findings: run.findings, dropped_count: run.droppedCount, error: run.error ?? null, created_at: run.createdAt,
    }))
  }
  async addFixChecks(reviewId: string, results: FixCheck[]) {
    if (!results.length) return
    must(await this.db.from('article_fix_checks').insert(results.map(r => ({ review_id: reviewId, comment_id: r.commentId, fixed: r.fixed, reason: r.reason }))))
  }
}
