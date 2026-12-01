import Anthropic from '@anthropic-ai/sdk'
import { type Brand, FINDINGS_SCHEMA, FIXCHECK_SCHEMA, FIXCHECK_SYSTEM, buildArticleInput, buildSystemPrompt } from './prompt'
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
const SOFT_LIMIT_MS = 80_000

export function anthropicClient(): AiClient {
  const anthropic = new Anthropic() // APIキーは環境変数。ブラウザへは渡さない
  return {
    async call({ system, user, schema, signal }) {
      // ストリームで受け取る。時間内に終わらなくても、それまでに出た分を使えるようにする。
      const sys = `${system}\n\n<JSON形式>\n出力は次のJSONスキーマに合う JSON オブジェクト1つだけにします。前置き・説明・コードブロック記号は書きません。\n${JSON.stringify(schema)}\n</JSON形式>`
      const soft = new AbortController() // 外側のタイムアウトより先に打ち切り、途中までの出力を拾う
      const onAbort = () => soft.abort()
      signal.addEventListener('abort', onAbort)
      const timer = setTimeout(() => soft.abort(), SOFT_LIMIT_MS)
      let text = ''
      let info = 'stop:aborted'
      const started: string[] = [] // 受信したブロック種別（原因調査用）
      try {
        // 考える段階で時間と出力枠を使い切らないよう、思考は無効にする（出力はJSONのみ）
        const stream = anthropic.messages.stream({
          model: MODEL, max_tokens: 16000, thinking: { type: 'disabled' },
          // レギュレーション入りのシステムプロンプトは毎回同じなので、キャッシュして入力料金を下げる
          system: [{ type: 'text', text: sys, cache_control: { type: 'ephemeral' } }], messages: [{ role: 'user', content: user }],
        }, { signal: soft.signal })
        stream.on('text', (t: string) => { text += t })
        stream.on('streamEvent', ev => { if (ev.type === 'content_block_start') started.push(ev.content_block.type) })
        const res = await stream.finalMessage()
        info = `stop:${res.stop_reason} blocks:${res.content.map(b => b.type).join(',')} out:${res.usage?.output_tokens} in:${res.usage?.input_tokens} cacheRead:${res.usage?.cache_read_input_tokens ?? 0} cacheWrite:${res.usage?.cache_creation_input_tokens ?? 0}`
        console.log(`[article-ai] usage ${info}`)
        if (res.stop_reason === 'max_tokens') console.warn(`[article-ai] output hit max_tokens (${info})`)
      } catch (e) {
        if (signal.aborted) throw e
        if (!text.trim()) throw soft.signal.aborted ? new AiTimeoutError(`timeout (no output before soft deadline; blocks:${started.join(',') || 'none'})`) : e
        console.warn(`[article-ai] soft deadline reached; using partial output (${text.length} chars)`)
      } finally {
        clearTimeout(timer)
        signal.removeEventListener('abort', onAbort)
      }
      if (!text.trim()) throw new AiParseError(`empty response (${info})`)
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
  const o = typeof out === 'string' ? safeJson(out, 'findings') : out
  const arr = (o as { findings?: unknown } | null)?.findings
  if (!Array.isArray(arr)) throw new AiParseError('findings is not an array')
  return arr.map(f => {
    const x = f as Record<string, unknown>
    if (typeof x?.quote !== 'string' || typeof x?.paragraph_id !== 'string' || typeof x?.reason !== 'string') throw new AiParseError('bad finding shape')
    return {
      quote: x.quote, paragraph_id: x.paragraph_id, reason: x.reason,
      regulation_name: typeof x.regulation_name === 'string' ? x.regulation_name : '',
      suggestion: typeof x.suggestion === 'string' ? x.suggestion : '',
      subject: typeof x.subject === 'string' ? x.subject : undefined,
    }
  })
}
/**
 * 出力が途中で切れたJSONから、配列（key）の中の「完全な要素」だけを取り出す。
 * 文字列の中の括弧は数えない。1件も取れなければ null。
 */
export function salvageArray(s: string, key: string): unknown[] | null {
  const k = s.indexOf(`"${key}"`)
  if (k < 0) return null
  const start = s.indexOf('[', k)
  if (start < 0) return null
  const items: unknown[] = []
  let depth = 0, inStr = false, esc = false, from = -1
  for (let i = start + 1; i < s.length; i++) {
    const c = s[i]
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue }
    if (c === '"') { inStr = true; continue }
    if (c === '{') { if (depth === 0) from = i; depth++ }
    else if (c === '}') {
      depth--
      if (depth === 0 && from >= 0) { try { items.push(JSON.parse(s.slice(from, i + 1))) } catch { /* 壊れた要素は捨てる */ } from = -1 }
    } else if (c === ']' && depth === 0) break
  }
  return items.length ? items : null
}

function safeJson(s: string, key?: string): unknown {
  // コードブロックや前置きが付いても、最初の { から最後の } までを読む
  const i = s.indexOf('{'), j = s.lastIndexOf('}')
  try { return JSON.parse(i >= 0 && j > i ? s.slice(i, j + 1) : s) } catch {
    // 出力が上限で途中で切れた場合は、完全な要素だけを使う
    const items = key ? salvageArray(s, key) : null
    if (items) { console.warn(`[article-ai] salvaged ${items.length} item(s) from truncated JSON`); return { [key as string]: items } }
    throw new AiParseError(`invalid json (head: ${s.slice(0, 60).replace(/\s+/g, ' ')})`)
  }
}

export type CheckResult = { findings: AiFinding[]; droppedCount: number; duplicateCount: number; rawCount: number }

/** 記事全体をレギュレーションに照らして判定する。検証（本文に無い quote を捨てる）と重複除外まで行う。 */
export async function runArticleCheck(args: {
  client: AiClient
  regulations: string
  /** 自社サービス。あれば、他社の記述と口コミは指摘しない */
  brand?: Brand
  paragraphs: Paragraph[]
  existing: AiFinding[]
  comments: Comment[]
  signal?: AbortSignal
  timeoutMs?: number
}): Promise<CheckResult> {
  const out = await callWithLimits(
    signal => args.client.call({
      system: buildSystemPrompt(args.regulations, args.brand),
      user: buildArticleInput(args.paragraphs),
      toolName: 'report_findings', schema: FINDINGS_SCHEMA, signal,
    }),
    { timeoutMs: args.timeoutMs ?? 100_000, signal: args.signal },
  )
  const parsed = parseFindings(out)
  // 他社の記述と口コミは指摘しない（AIが紛れ込ませた分もここで除く）
  const raw = parsed.filter(f => f.subject !== 'other' && f.subject !== 'review')
  if (raw.length < parsed.length) console.log(`[article-ai] skipped ${parsed.length - raw.length} finding(s) about other companies / reviews`)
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
  const o = typeof out === 'string' ? safeJson(out, 'results') : out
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
