import type { Anchor, Locate, Paragraph } from './types'

export const CONTEXT_LEN = 20

export function buildAnchor(paragraphId: string, paragraphText: string, start: number, quote: string): Anchor {
  return {
    paragraphId,
    before: paragraphText.slice(Math.max(0, start - CONTEXT_LEN), start),
    after: paragraphText.slice(start + quote.length, start + quote.length + CONTEXT_LEN),
    start,
  }
}

function allIndexes(text: string, quote: string): number[] {
  const out: number[] = []
  if (!quote) return out
  let i = text.indexOf(quote)
  while (i >= 0) { out.push(i); i = text.indexOf(quote, i + 1) }
  return out
}

function commonSuffix(a: string, b: string): number {
  let n = 0
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++
  return n
}
function commonPrefix(a: string, b: string): number {
  let n = 0
  while (n < a.length && n < b.length && a[n] === b[n]) n++
  return n
}

/** 1つの段落内で、quote の出現位置を文脈で選ぶ。見つからなければ null。 */
function pick(text: string, quote: string, anchor: Anchor): number | null {
  const idx = allIndexes(text, quote)
  if (idx.length === 0) return null
  if (idx.length === 1) return idx[0]
  let best = idx[0], bestScore = -1
  for (const i of idx) {
    const before = text.slice(Math.max(0, i - CONTEXT_LEN), i)
    const after = text.slice(i + quote.length, i + quote.length + CONTEXT_LEN)
    const score = commonSuffix(before, anchor.before) + commonPrefix(after, anchor.after)
    // 同点なら保存時の開始位置に近い方
    if (score > bestScore || (score === bestScore && Math.abs(i - anchor.start) < Math.abs(best - anchor.start))) {
      best = i; bestScore = score
    }
  }
  return best
}

/**
 * quote と前後の文脈で、記事の中から位置を探す。
 * 元の段落を先に見て、無ければ他の段落（本文が動いた場合）を探す。
 * 全体で複数ある場合は、文脈の一致が最も強い所を選ぶ。見つからなければ null（番号は消さない）。
 */
export function locate(paragraphs: Paragraph[], quote: string, anchor: Anchor): Locate | null {
  const own = paragraphs.find(p => p.id === anchor.paragraphId)
  if (own) {
    const i = pick(own.text, quote, anchor)
    if (i !== null) return { paragraphId: own.id, start: i, end: i + quote.length }
  }
  let best: { loc: Locate; score: number } | null = null
  for (const p of paragraphs) {
    if (p === own) continue
    for (const i of allIndexes(p.text, quote)) {
      const before = p.text.slice(Math.max(0, i - CONTEXT_LEN), i)
      const after = p.text.slice(i + quote.length, i + quote.length + CONTEXT_LEN)
      const score = commonSuffix(before, anchor.before) + commonPrefix(after, anchor.after)
      if (!best || score > best.score) best = { loc: { paragraphId: p.id, start: i, end: i + quote.length }, score }
    }
  }
  return best ? best.loc : null
}

/**
 * 指摘箇所を、段落ごとの範囲（先頭から順）で返す。1段落なら要素1つ。
 * 複数段落の指摘は、各段落の保存時の範囲で本文が一致すればそのまま、違えば段落内の文字列で探し直す。
 * どれか1つでも見つからなければ null（位置を特定できない）。
 */
export function locateSegments(paragraphs: Paragraph[], quote: string, anchor: Anchor): Locate[] | null {
  // 四角形の指摘は quote が本文と一致しないことがあるため、必ず段落の範囲（segments）で探す
  if (!anchor.region && (!anchor.segments || anchor.segments.length <= 1)) {
    const l = locate(paragraphs, quote, anchor)
    return l ? [l] : null
  }
  const out: Locate[] = []
  for (const seg of anchor.segments ?? []) {
    const p = paragraphs.find(x => x.id === seg.paragraphId)
    if (p && p.text.slice(seg.start, seg.end) === seg.text) { out.push({ paragraphId: p.id, start: seg.start, end: seg.end }); continue }
    const l = locate(paragraphs, seg.text, { paragraphId: seg.paragraphId, before: '', after: '', start: seg.start })
    if (!l) return null
    out.push(l)
  }
  return out
}
