import type { AiFinding, Comment, Paragraph } from './types'

export type RawFinding = {
  quote: string
  paragraph_id: string
  reason: string
  regulation_name: string
  suggestion: string
  /** 記述の主体。other（他社）と review（口コミ）は指摘しない */
  subject?: string
}

/** 正規化した quote と段落ID。 */
export function findingKey(quote: string, paragraphId: string): string {
  const q = quote.normalize('NFKC').replace(/\s+/g, '').toLowerCase()
  return `${paragraphId}::${q}`
}

/**
 * AIの指摘の検証（必須）。
 * quote が段落本文に完全に含まれなければ捨てる。段落IDが無い/違う場合は、全段落から一意に見つかる時だけ補正する。
 */
export function validateFindings(raw: RawFinding[], paragraphs: Paragraph[]): { valid: RawFinding[]; dropped: number } {
  const valid: RawFinding[] = []
  let dropped = 0
  for (const f of raw) {
    const quote = f.quote ?? ''
    if (!quote.trim()) { dropped++; continue }
    const own = paragraphs.find(p => p.id === f.paragraph_id)
    if (own && own.text.includes(quote)) { valid.push(f); continue }
    const hits = paragraphs.filter(p => p.text.includes(quote))
    if (hits.length >= 1 && !own) { valid.push({ ...f, paragraph_id: hits[0].id }); continue }
    dropped++
  }
  if (dropped > 0) console.warn(`[article-ai] dropped ${dropped} finding(s): quote not found in paragraph text`)
  return { valid, dropped }
}

/**
 * 重複の判定。key が既存の AiFinding（追加済み・未追加とも）か、既存コメントの aiKey にあれば追加しない。
 * コメントを削除したときは releaseFindings で finding を未追加に戻す。finding 自体は一覧に残るので、
 * 同じ指摘が再び来ても二重には並ばず、ポップアップの未追加の項目から追加できる。
 */
export function dedupeFindings(
  incoming: RawFinding[],
  existing: AiFinding[],
  comments: Comment[],
): RawFinding[] {
  const seen = new Set<string>(existing.map(f => f.key))
  for (const c of comments) if (c.aiKey) seen.add(c.aiKey)
  const out: RawFinding[] = []
  for (const f of incoming) {
    const k = findingKey(f.quote, f.paragraph_id)
    if (seen.has(k)) continue
    seen.add(k)
    out.push(f)
  }
  return out
}

/** コメント削除時：そのコメントに紐づく finding を未追加（採用）に戻す。 */
export function releaseFindings(findings: AiFinding[], deletedCommentId: string): AiFinding[] {
  return findings.map(f =>
    f.addedCommentId === deletedCommentId ? { ...f, addedCommentId: null, decision: 'adopt' } : f)
}
