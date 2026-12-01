import type { AiClient } from './ai'
import { AI_FINDINGS } from './fixture'

/**
 * 開発・自動テスト用のモックAI（本物のモデルではない）。固定データ（md 5-3）と同じ結果を返す。
 * 修正確認は、修正後の本文に注釈や指摘の表現が残っているかで機械的に決める。
 */
export function scriptedAi(getParagraphs: () => { id: string; text: string }[], delayMs = 0): AiClient {
  const wait = (ms: number, signal: AbortSignal) => new Promise<void>((res, rej) => {
    if (!ms) return res()
    const t = setTimeout(res, ms)
    signal.addEventListener('abort', () => { clearTimeout(t); rej(new Error('aborted')) })
  })
  return {
    async call({ toolName, user, signal }) {
      await wait(delayMs, signal)
      if (toolName === 'report_findings') {
        const ps = getParagraphs()
        return {
          findings: AI_FINDINGS.map(f => ({
            quote: f.quote, paragraph_id: ps.find(p => p.text.includes(f.quote))!.id,
            regulation_name: f.reason, reason: f.text, suggestion: f.suggestion,
          })),
        }
      }
      const results = [...user.matchAll(/<comment id="([^"]+)">\n指摘内容：([\s\S]*?)\n指摘した文字列：(.*)\nbefore：(.*)\nafter：(.*)\n<\/comment>/g)].map(m => {
        const [, id, text, quote, , after] = m
        const fixed = text.includes('調査') ? after.includes('※HALESEE') : text.includes('注釈必要') ? after.includes('最大10社※') : !after.includes(quote)
        const reason = !fixed ? `「${quote}」が残っています`
          : text.includes('調査') ? '出典の注釈が追加されています'
          : text.includes('注釈必要') ? '「最大10社※」と注釈が追加されています' : '表現が直っています'
        return { comment_id: id, fixed, reason }
      })
      return { results }
    },
  }
}
