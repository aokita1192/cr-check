'use client'

import { useState } from 'react'
import { Check, Sparkles, X } from 'lucide-react'
import Modal from './Modal'
import type { AiFinding } from '@/lib/article/types'

export type FindingState = { decision: 'adopt' | 'reject'; text: string }

export default function AiResultDialog({ findings, numberOf, notice, adding, onClose, onAdd }: {
  findings: AiFinding[]
  /** 追加済みコメントの番号（削除済みなら undefined） */
  numberOf: (commentId: string) => number | undefined
  notice?: string
  adding: boolean
  onClose: () => void
  onAdd: (edits: { key: string; decision: 'adopt' | 'reject'; editedText: string }[]) => void
}) {
  const [state, setState] = useState<Record<string, FindingState>>(() =>
    Object.fromEntries(findings.map(f => [f.key, { decision: f.decision, text: f.editedText }])))
  const isAdded = (f: AiFinding) => !!f.addedCommentId && numberOf(f.addedCommentId) !== undefined
  const st = (f: AiFinding): FindingState => state[f.key] ?? { decision: 'adopt', text: f.editedText }
  const open = findings.filter(f => !isAdded(f))
  const adopt = open.filter(f => st(f).decision === 'adopt').length
  const reject = open.filter(f => st(f).decision === 'reject').length
  const added = findings.length - open.length
  const setAll = (d: 'adopt' | 'reject') => setState(s => ({ ...s, ...Object.fromEntries(open.map(f => [f.key, { ...st(f), decision: d }])) }))
  const addable = open.filter(f => st(f).decision === 'adopt' && st(f).text.trim())
  const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9A87FF]'

  return (
    <Modal labelledBy="ai-result-title" onClose={onClose} className="w-[760px] max-w-full max-h-[calc(100vh-32px)] flex flex-col">
      <div className="px-6 pt-4 pb-3 flex items-start justify-between gap-4">
        <div>
          <h2 id="ai-result-title" className="text-[19px] font-bold inline-flex items-center gap-2"><Sparkles className="w-5 h-5 text-[#A794FF]" aria-hidden />AI判定の結果</h2>
          <p className="mt-1.5 text-[13px] text-[#B4B9C4]">採用した指摘は、内容を直してから修正コメントに追加できます。</p>
        </div>
        <button type="button" onClick={onClose} aria-label="閉じる" className={`w-8 h-8 shrink-0 rounded-lg border border-[#2A2E37] inline-flex items-center justify-center hover:bg-[#262A33] ${focus}`}><X className="w-4 h-4" aria-hidden /></button>
      </div>
      <div className="px-6 py-3 border-y border-[#2A2E37] flex items-center justify-between">
        <p className="text-[13px]" data-testid="ai-counts">
          採用 <b>{adopt}</b><span className="text-[#8F95A3]"> ／ </span>不採用 <b>{reject}</b><span className="text-[#8F95A3]"> ／ </span>追加済み <b className="text-[#5BE3A0]">{added}</b>
        </p>
        <div className="flex gap-2">
          <button type="button" onClick={() => setAll('adopt')} className={`h-8 px-3 rounded-lg border border-[#2A2E37] bg-[#1D2027] text-[13px] whitespace-nowrap hover:bg-[#262A33] ${focus}`}>すべて採用</button>
          <button type="button" onClick={() => setAll('reject')} className={`h-8 px-3 rounded-lg border border-[#2A2E37] bg-[#1D2027] text-[13px] whitespace-nowrap hover:bg-[#262A33] ${focus}`}>すべて不採用</button>
        </div>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4 flex flex-col gap-3">
        {notice && <p role="status" className="px-3 py-2.5 rounded-lg border border-[#2A2E37] bg-[#1D2027] text-[13px]">{notice}</p>}
        {findings.length === 0 && <p className="text-sm text-[#B4B9C4]">指摘はありませんでした。</p>}
        {findings.map((f, i) => {
          const done = isAdded(f)
          const s = st(f)
          const rejected = !done && s.decision === 'reject'
          const no = f.addedCommentId ? numberOf(f.addedCommentId) : undefined
          return (
            <section key={f.key} data-testid="finding" aria-label={`A${i + 1}`}
              className={`rounded-lg p-3.5 border ${done ? 'border-[#5BE3A0]/50 bg-[#5BE3A0]/[.04]' : rejected ? 'border-[#2A2E37] bg-[#16181D]' : 'border-[#6F4CFF]'}`}>
              <div className={`flex items-center gap-3 ${rejected ? 'opacity-50' : ''}`}>
                <span className="h-6 min-w-6 px-1.5 rounded-full bg-[#6F4CFF] text-white text-xs font-bold inline-flex items-center justify-center">A{i + 1}</span>
                <span className="h-6 px-2.5 rounded-full bg-[#6F4CFF]/20 text-[#C3B6FF] text-xs inline-flex items-center">{f.regulationName}</span>
                <div className="ml-auto">
                  {done ? (
                    <span className="h-7 px-3 rounded-full bg-[#5BE3A0]/15 text-[#5BE3A0] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"><Check className="w-3 h-3" strokeWidth={3} aria-hidden />修正コメント No.{no} に追加済み</span>
                  ) : (
                    <div role="radiogroup" aria-label={`A${i + 1} の採否`} className="inline-flex p-0.5 rounded-lg bg-[#0E0F13] border border-[#2A2E37]">
                      {(['adopt', 'reject'] as const).map(d => (
                        <button key={d} type="button" role="radio" aria-checked={s.decision === d}
                          onClick={() => setState(x => ({ ...x, [f.key]: { ...s, decision: d } }))}
                          className={`h-7 px-3 rounded-md text-[13px] font-bold whitespace-nowrap ${focus} ${s.decision === d ? (d === 'adopt' ? 'bg-[#6F4CFF] text-white' : 'bg-[#2A2E37] text-[#FF9A9A]') : 'text-[#B4B9C4]'}`}>
                          {d === 'adopt' ? '採用' : '不採用'}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              <div className={rejected || done ? 'opacity-60' : ''}>
                <p className="mt-3 pl-2.5 border-l-[3px] border-[#6F4CFF] text-[13px] text-[#B4B9C4]">「{f.quote}」</p>
                {f.suggestion && <p className="mt-3 text-[13px] text-[#B4B9C4]">修正案：「{f.suggestion}」</p>}
                <label htmlFor={`edit-${f.key}`} className="block mt-3 text-xs text-[#B4B9C4]">指摘内容（編集できます）</label>
                <textarea id={`edit-${f.key}`} rows={2} value={done ? f.editedText : s.text} disabled={done || rejected}
                  onChange={e => setState(x => ({ ...x, [f.key]: { ...s, text: e.target.value } }))}
                  className={`mt-1.5 w-full rounded-lg bg-[#0E0F13] border border-[#2A2E37] px-3 py-2 text-sm leading-relaxed resize-none ${focus}`} />
              </div>
            </section>
          )
        })}
      </div>
      <div className="px-6 py-3.5 border-t border-[#2A2E37] flex items-center justify-between gap-4">
        <p className="text-[13px] text-[#B4B9C4]">閉じても、画面下の「AI判定の結果」から開き直せます。</p>
        <div className="flex gap-3 shrink-0">
          <button type="button" onClick={onClose} className={`h-10 px-5 rounded-lg border border-[#2A2E37] bg-[#16181D] text-sm font-medium whitespace-nowrap hover:bg-[#262A33] ${focus}`}>閉じる</button>
          <button type="button" disabled={addable.length === 0 || adding}
            onClick={() => onAdd(findings.map(f => ({ key: f.key, decision: st(f).decision, editedText: st(f).text })))}
            className={`h-10 px-5 rounded-lg text-sm font-bold whitespace-nowrap ${focus} ${addable.length === 0 || adding ? 'bg-[#6F4CFF]/40 text-white/60 cursor-not-allowed' : 'bg-[#6F4CFF] text-white hover:bg-[#7F60FF]'}`}>
            {addable.length === 0 ? '採用した指摘がありません' : `採用した${addable.length}件を修正コメントに追加`}
          </button>
        </div>
      </div>
    </Modal>
  )
}
