'use client'

import { Check } from 'lucide-react'

/** 「修正済みにする」/「修正済み」ボタン（動画・記事で共通）。 */
export default function FixedToggleButton({ done, onToggle, disabled }: { done: boolean; onToggle: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      disabled={disabled}
      onClick={e => { e.stopPropagation(); onToggle() }}
      className={`h-[34px] px-3 rounded-lg inline-flex items-center gap-2 text-[13px] font-bold whitespace-nowrap shrink-0 border transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9A87FF] ${
        done
          ? 'border-[#5BE3A0]/60 bg-[#5BE3A0]/10 text-[#5BE3A0]'
          : 'border-[#4A4F5C] bg-transparent text-[#ECEEF2] hover:bg-[#262A33]'
      }`}
    >
      {done
        ? <span className="w-4 h-4 rounded-[4px] bg-[#5BE3A0] text-[#0E0F13] inline-flex items-center justify-center"><Check className="w-3 h-3" strokeWidth={3} aria-hidden /></span>
        : <span className="w-4 h-4 rounded-[4px] border-2 border-[#8F95A3]" aria-hidden />}
      {done ? '修正済み' : '修正済みにする'}
    </button>
  )
}
