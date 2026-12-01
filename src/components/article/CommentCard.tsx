'use client'

import FixedToggleButton from '@/components/FixedToggleButton'
import { fmtDate } from '@/lib/article/client-types'
import type { Comment } from '@/lib/article/types'
import { Sparkles, AlertTriangle, Check } from 'lucide-react'

const authorName = (c: Comment) => (c.source === 'ai' ? 'AI判定' : c.createdBy.split('@')[0])

export default function CommentCard({ c, n, selected, located, onSelect, onToggle, onDelete, mode = 'review', cardRef }: {
  c: Comment; n: number; selected: boolean; located: boolean
  onSelect: () => void; onToggle: () => void; onDelete?: () => void
  mode?: 'review' | 'compare'
  cardRef?: (el: HTMLDivElement | null) => void
}) {
  const ai = c.source === 'ai'
  const done = c.status === 'done'
  const strike = mode === 'review' && done
  const statusLabel = c.status === 'done' ? '修正済み' : c.status === 'reopen' ? '再指摘' : '未対応'
  const statusCls = c.status === 'done' ? 'bg-[#5BE3A0]/15 text-[#5BE3A0]' : c.status === 'reopen' ? 'bg-[#FF8A8A]/15 text-[#FF8A8A]' : 'bg-[#2A2E37] text-[#B4B9C4]'
  return (
    <div ref={cardRef} data-testid="comment-card" data-cid={c.id} data-selected={selected} data-status={c.status}
      onClick={onSelect} role="group" aria-label={`コメント ${n}`}
      className={`p-3.5 rounded-xl flex flex-col gap-2.5 cursor-pointer transition-colors ${strike ? 'opacity-55' : ''} ${selected ? 'bg-[#FFB020]/[.08] border-[1.5px] border-[#FFB020]' : 'bg-[#1D2027] border border-[#2A2E37] hover:border-[#3A3F4B]'}`}>
      <div className="flex items-center gap-2.5">
        <span className={`w-[26px] h-[26px] shrink-0 rounded-full text-[13px] font-bold inline-flex items-center justify-center ${ai ? 'bg-[#6F4CFF] text-white' : 'bg-[#FFB020] text-[#1A1200]'} ${ai && selected ? 'ring-2 ring-[#8A6A1A]' : ''}`}>{n}</span>
        <span className="text-sm text-[#B4B9C4]">{authorName(c)}</span>
        {ai && <span className="h-6 px-2 rounded-full bg-[#6F4CFF]/25 text-[#C3B6FF] text-xs font-bold inline-flex items-center gap-1"><Sparkles className="w-3 h-3" aria-hidden />AI</span>}
        {!located && <span className="h-6 px-2 rounded-full bg-[#FF8A8A]/15 text-[#FF8A8A] text-xs font-bold inline-flex items-center gap-1 whitespace-nowrap"><AlertTriangle className="w-3 h-3" aria-hidden />位置を特定できません</span>}
        <span className="ml-auto font-mono text-xs text-[#8F95A3]">{mode === 'compare' ? <span className={`px-2.5 py-1 rounded-md text-xs font-bold font-sans ${statusCls}`}>{statusLabel}</span> : fmtDate(c.createdAt)}</span>
      </div>
      <p className={`pl-2.5 border-l-[3px] text-[13px] text-[#B4B9C4] whitespace-pre-line line-clamp-3 ${ai ? 'border-[#6F4CFF]' : 'border-[#FFB020]'}`}>「{c.quote}」</p>
      {ai && c.suggestion && <p className="text-[13px] text-[#B4B9C4]">修正案：「{c.suggestion}」</p>}
      <p className={`text-sm leading-relaxed whitespace-pre-wrap ${strike ? 'line-through' : ''}`}>{c.text}</p>
      {ai && c.regulationName && <div><span className="h-7 px-3 rounded-full bg-[#2A2E37] text-[#C3B6FF] text-xs inline-flex items-center">{c.regulationName}</span></div>}
      {mode === 'compare' && c.fixReason && (
        <p className={`text-sm inline-flex items-start gap-1.5 ${c.status === 'done' ? 'text-[#5BE3A0]' : 'text-[#FF8A8A]'}`}>
          {c.status === 'done' ? <Check className="w-4 h-4 mt-0.5 shrink-0" aria-hidden /> : <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden />}
          <span>AI確認：{c.fixReason}</span>
        </p>
      )}
      <div className="flex items-center justify-between">
        <FixedToggleButton done={done} onToggle={onToggle} />
        {onDelete && (
          <button type="button" onClick={e => { e.stopPropagation(); onDelete() }}
            className="text-[13px] text-[#8F95A3] hover:text-[#FF9A9A] px-2 py-1 rounded whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9A87FF]">削除</button>
        )}
      </div>
    </div>
  )
}
