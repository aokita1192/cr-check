import type { Paragraph } from './types'

function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>()
  const t = s.replace(/\s+/g, '')
  for (let i = 0; i < t.length - 1; i++) { const g = t.slice(i, i + 2); m.set(g, (m.get(g) ?? 0) + 1) }
  return m
}
function dice(a: string, b: string): number {
  const A = bigrams(a), B = bigrams(b)
  let inter = 0, na = 0, nb = 0
  for (const v of A.values()) na += v
  for (const v of B.values()) nb += v
  for (const [g, v] of A) inter += Math.min(v, B.get(g) ?? 0)
  return na + nb === 0 ? 0 : (2 * inter) / (na + nb)
}

/**
 * 修正前の段落ごとに、修正後で最も近い段落を対応づける（同期スクロール・ピン位置用）。
 * 類似度が低い（0.3未満）場合は対応なし。順序が逆転しないよう、前の対応より後ろだけを探す。
 */
export function mapParagraphs(before: Paragraph[], after: Paragraph[]): Map<string, string> {
  const out = new Map<string, string>()
  let from = 0
  for (const b of before) {
    let best = -1, bestScore = 0
    for (let j = from; j < after.length; j++) {
      const s = dice(b.text, after[j].text)
      if (s > bestScore) { bestScore = s; best = j }
    }
    if (best >= 0 && bestScore >= 0.3) { out.set(b.id, after[best].id); from = best + 1 }
  }
  return out
}

/** 差分表示用：修正後の段落テキストのうち、修正前に無い部分（追加・変更）の範囲（UTF-16位置）を返す。 */
export function diffRanges(beforeText: string, afterText: string): { start: number; end: number }[] {
  const a = [...beforeText], b = [...afterText]
  const n = a.length, m = b.length
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
  const inCommon = new Array(m).fill(false)
  let i = 0, j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) { inCommon[j] = true; i++; j++ }
    else if (dp[i + 1][j] >= dp[i][j + 1]) i++
    else j++
  }
  const ranges: { start: number; end: number }[] = []
  let s = -1
  for (let k = 0; k <= m; k++) {
    const changed = k < m && !inCommon[k]
    if (changed && s < 0) s = k
    if (!changed && s >= 0) { if (k - s >= 2) ranges.push({ start: s, end: k }); s = -1 }
  }
  const idx: number[] = []
  let pos = 0
  for (const ch of b) { idx.push(pos); pos += ch.length }
  idx.push(pos)
  return ranges.map(r => ({ start: idx[r.start], end: idx[r.end] }))
}
