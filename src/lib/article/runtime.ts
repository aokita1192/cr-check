import { anthropicClient, type AiClient } from './ai'
import { AFTER_HTML, BEFORE_HTML } from './fixture'
import { scriptedAi } from './mock-ai'
import { MemoryStore, type ArticleStore } from './store'
import { SupabaseStore } from './supabase-store'
import type { Deps } from './service'

// ARTICLE_MOCK=1（本番ビルドでは無効）：固定データ・メモリ保存・モックAIで動かす。画面の検証用。
export const isMock = () => process.env.ARTICLE_MOCK === '1' && process.env.NODE_ENV !== 'production'

const g = globalThis as unknown as { __articleStore?: ArticleStore; __articleFetchCount?: Map<string, number> }

export function getDeps(): Deps {
  if (isMock()) {
    const store = (g.__articleStore ??= new MemoryStore()) as MemoryStore
    const counts = (g.__articleFetchCount ??= new Map())
    const delay = Number(process.env.ARTICLE_MOCK_DELAY_MS ?? 6000)
    const ai: AiClient = scriptedAi(() => store.snapshots.find(s => s.kind === 'first')!.paragraphs, delay)
    return {
      store,
      ai: () => ai,
      // 1回目の取得は修正前、2回目以降（再取得）は修正後の記事
      getHtml: async url => {
        const n = (counts.get(url) ?? 0) + 1
        counts.set(url, n)
        return { html: n === 1 ? BEFORE_HTML : AFTER_HTML, finalUrl: url }
      },
      getRegs: async () => '【No.1】モック基準',
    }
  }
  return { store: (g.__articleStore ??= new SupabaseStore()), ai: () => anthropicClient() }
}
