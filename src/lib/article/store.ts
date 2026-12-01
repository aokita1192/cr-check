import type { AiFinding, AiRun, Comment, FixCheck, Review, Snapshot } from './types'
import { releaseFindings } from './findings'

export interface ArticleStore {
  createReview(review: Review, first: Snapshot): Promise<void>
  getReview(id: string): Promise<Review | null>
  getSnapshots(reviewId: string): Promise<{ first: Snapshot | null; latestRefetch: Snapshot | null }>
  addRefetch(snap: Snapshot): Promise<void>
  listComments(reviewId: string): Promise<Comment[]>
  addComment(c: Comment): Promise<void>
  updateComment(id: string, patch: Partial<Comment>): Promise<Comment | null>
  /** コメント削除。紐づく AiFinding を未追加に戻す。 */
  deleteComment(reviewId: string, id: string): Promise<void>
  getLatestRun(reviewId: string): Promise<AiRun | null>
  getRun(id: string): Promise<AiRun | null>
  saveRun(run: AiRun): Promise<void>
  addFixChecks(reviewId: string, results: FixCheck[]): Promise<void>
}

/** 自動テスト・開発用のメモリ実装。 */
export class MemoryStore implements ArticleStore {
  reviews = new Map<string, Review>()
  snapshots: Snapshot[] = []
  comments: Comment[] = []
  runs: AiRun[] = []
  fixChecks: (FixCheck & { reviewId: string })[] = []

  async createReview(review: Review, first: Snapshot) { this.reviews.set(review.id, review); this.snapshots.push(first) }
  async getReview(id: string) { return this.reviews.get(id) ?? null }
  async getSnapshots(reviewId: string) {
    const s = this.snapshots.filter(x => x.reviewId === reviewId)
    const refetches = s.filter(x => x.kind === 'refetch').sort((a, b) => (a.fetchedAt < b.fetchedAt ? 1 : -1))
    return { first: s.find(x => x.kind === 'first') ?? null, latestRefetch: refetches[0] ?? null }
  }
  async addRefetch(snap: Snapshot) { this.snapshots.push(snap) }
  async listComments(reviewId: string) { return this.comments.filter(c => c.reviewId === reviewId) }
  async addComment(c: Comment) { this.comments.push(c) }
  async updateComment(id: string, patch: Partial<Comment>) {
    const i = this.comments.findIndex(c => c.id === id)
    if (i < 0) return null
    this.comments[i] = { ...this.comments[i], ...patch }
    return this.comments[i]
  }
  async deleteComment(reviewId: string, id: string) {
    this.comments = this.comments.filter(c => c.id !== id)
    for (const run of this.runs.filter(r => r.reviewId === reviewId)) run.findings = releaseFindings(run.findings, id)
  }
  async getLatestRun(reviewId: string) {
    const r = this.runs.filter(x => x.reviewId === reviewId)
    return r.length ? r[r.length - 1] : null
  }
  async getRun(id: string) { return this.runs.find(r => r.id === id) ?? null }
  async saveRun(run: AiRun) {
    const i = this.runs.findIndex(r => r.id === run.id)
    if (i >= 0) this.runs[i] = run; else this.runs.push(run)
  }
  async addFixChecks(reviewId: string, results: FixCheck[]) { for (const r of results) this.fixChecks.push({ ...r, reviewId }) }
}

export type { AiFinding }
