import Anthropic from '@anthropic-ai/sdk'
import { FINDINGS_SCHEMA, FIXCHECK_SCHEMA, FIXCHECK_SYSTEM, buildArticleInput, buildSystemPrompt } from './prompt'
import { dedupeFindings, findingKey, validateFindings, type RawFinding } from './findings'
import type { AiFinding, Comment, FixCheck, Paragraph } from './types'

export class AiParseError extends Error {}
export class AiTimeoutError extends Error {}
export class AiAbortError extends Error {}

export const AI_FAILED_MESSAGE = '判定に失敗しました。もう一度お試しください'

/** AI 呼び出しの境界。テストではモックに差し替える。ツール入力（JSON）を返す。 */
export interface AiClient {
  call(args: { system: string; user: string; toolName: string; schema: object; signal: AbortSignal }): Promise<unknown>
}

const MODEL = 'claude-sonnet-5'

export function anthropicClient(): AiClient {
  const anthropic = new Anthropic() // APIキーは環境変数。ブラウザへは渡さない
  return {
    async call({ system, user, schema, signal }) {
      // 既存の他機能と同じく、テキストで返させる。出力はJSONスキーマで固定し、サーバー側で検証する。
      const res = await anthropic.messages.create({
        model: MODEL,
        max_tokens: 8000,
        system: `${system}\n\n<JSON形式>\n出力は次のJSONスキーマに合う JSON オブジェクト1つだけにします。前置き・説明・コードブロック記号は書きません。\n${JSON.stringify(schema)}\n</JSON形式>`,
        messages: [{ role: 'user', content: user }],
      }, { signal })
      const text = res.content.filter((b): b is Anthropic.TextBlock => b.type === 'text').map(b => b.text).join('')
      if (!text.trim()) throw new AiParseError('empty response')
      return text
    },
  }
}

/** タイムアウトと中止を AbortSignal にまとめ、結果を型付きエラーにそろえる。 */
export async function callWithLimits<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  opts: { timeoutMs: number; signal?: AbortSignal },
): Promise<T> {
  const ctrl = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; ctrl.abort() }, opts.timeoutMs)
  const onAbort = () => ctrl.abort()
  if (opts.signal?.aborted) ctrl.abort()
  opts.signal?.addEventListener('abort', onAbort)
  try {
    return await new Promise<T>((resolve, reject) => {
      ctrl.signal.addEventListener('abort', () => reject(timedOut ? new AiTimeoutError('timeout') : new AiAbortError('aborted')))
      if (ctrl.signal.aborted) return reject(timedOut ? new AiTimeoutError('timeout') : new AiAbortError('aborted'))
      fn(ctrl.signal).then(resolve, e => reject(ctrl.signal.aborted ? (timedOut ? new AiTimeoutError('timeout') : new AiAbortError('aborted')) : e))
    })
  } finally {
    clearTimeout(timer)
    opts.signal?.removeEventListener('abort', onAbort)
  }
}

function parseFindings(out: unknown): RawFinding[] {
  const o = typeof out === 'string' ? safeJson(out) : out
  const arr = (o as { findings?: unknown } | null)?.findings
  if (!Array.isArray(arr)) throw new AiParseError('findings is not an array')
  return arr.map(f => {
    const x = f as Record<string, unknown>
    if (typeof x?.quote !== 'string' || typeof x?.paragraph_id !== 'string' || typeof x?.reason !== 'string') throw new AiParseError('bad finding shape')
    return {
      quote: x.quote, paragraph_id: x.paragraph_id, reason: x.reason,
      regulation_name: typeof x.regulation_name === 'string' ? x.regulation_name : '',
      suggestion: typeof x.suggestion === 'string' ? x.suggestion : '',
    }
  })
}
function safeJson(s: string): unknown {
  // コードブロックや前置きが付いても、最初の { から最後の } までを読む
  const i = s.indexOf('{'), j = s.lastIndexOf('}')
  try { return JSON.parse(i >= 0 && j > i ? s.slice(i, j + 1) : s) } catch { throw new AiParseError('invalid json') }
}

export type CheckResult = { findings: AiFinding[]; droppedCount: number; duplicateCount: number; rawCount: number }

/** 記事全体をレギュレーションに照らして判定する。検証（本文に無い quote を捨てる）と重複除外まで行う。 */
export async function runArticleCheck(args: {
  client: AiClient
  regulations: string
  paragraphs: Paragraph[]
  existing: AiFinding[]
  comments: Comment[]
  signal?: AbortSignal
  timeoutMs?: number
}): Promise<CheckResult> {
  const out = await callWithLimits(
    signal => args.client.call({
      system: buildSystemPrompt(args.regulations),
      user: buildArticleInput(args.paragraphs),
      toolName: 'report_findings', schema: FINDINGS_SCHEMA, signal,
    }),
    { timeoutMs: args.timeoutMs ?? 90_000, signal: args.signal },
  )
  const raw = parseFindings(out)
  const { valid, dropped } = validateFindings(raw, args.paragraphs)
  const fresh = dedupeFindings(valid, args.existing, args.comments)
  const findings: AiFinding[] = fresh.map(f => ({
    key: findingKey(f.quote, f.paragraph_id),
    quote: f.quote, paragraphId: f.paragraph_id, reason: f.reason,
    regulationName: f.regulation_name, suggestion: f.suggestion,
    decision: 'adopt', editedText: f.reason, addedCommentId: null,
  }))
  return { findings, droppedCount: dropped, duplicateCount: valid.length - fresh.length, rawCount: raw.length }
}

export type FixTarget = { commentId: string; text: string; quote: string; beforeText: string; afterText: string }

/** 「AIで修正を確認」：指摘した箇所だけを見直し、直っているかを判定する。 */
export async function runFixCheck(args: {
  client: AiClient
  targets: FixTarget[]
  signal?: AbortSignal
  timeoutMs?: number
}): Promise<FixCheck[]> {
  if (!args.targets.length) return []
  const user = args.targets.map(t =>
    `<comment id="${t.commentId}">\n指摘内容：${t.text}\n指摘した文字列：${t.quote}\nbefore：${t.beforeText}\nafter：${t.afterText}\n</comment>`).join('\n')
  const out = await callWithLimits(
    signal => args.client.call({ system: FIXCHECK_SYSTEM, user, toolName: 'report_fix_checks', schema: FIXCHECK_SCHEMA, signal }),
    { timeoutMs: args.timeoutMs ?? 90_000, signal: args.signal },
  )
  const o = typeof out === 'string' ? safeJson(out) : out
  const arr = (o as { results?: unknown } | null)?.results
  if (!Array.isArray(arr)) throw new AiParseError('results is not an array')
  const ids = new Set(args.targets.map(t => t.commentId))
  const results: FixCheck[] = []
  for (const r of arr) {
    const x = r as Record<string, unknown>
    if (typeof x?.comment_id !== 'string' || typeof x?.fixed !== 'boolean') throw new AiParseError('bad result shape')
    if (ids.has(x.comment_id)) results.push({ commentId: x.comment_id, fixed: x.fixed, reason: typeof x.reason === 'string' ? x.reason : '' })
  }
  // 返ってこなかったコメントは判定不能：直っていない扱いにはせず、結果から外す
  return results
}
