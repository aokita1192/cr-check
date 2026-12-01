'use client'

import { Check, Sparkles } from 'lucide-react'
import Modal from './Modal'

/** AI判定／AIで修正を確認 の進行画面（画面中央）。 */
export default function ProgressDialog({ title, subtitle, steps, progress, stage, onCancel }: {
  title: string; subtitle: string; steps: [string, string, string]; progress: number; stage: number; onCancel: () => void
}) {
  return (
    <Modal labelledBy="progress-title" onClose={onCancel} className="w-[440px] max-w-full px-8 pt-8 pb-7">
      <div className="flex flex-col items-center">
        <div className="relative w-[72px] h-[72px] rounded-full border-[3px] border-[#2A2E37] flex items-center justify-center">
          <span className="absolute inset-[-3px] rounded-full border-[3px] border-transparent border-t-[#6F4CFF] animate-spin" aria-hidden />
          <Sparkles className="w-6 h-6 text-[#A794FF]" aria-hidden />
        </div>
        <h2 id="progress-title" className="mt-5 text-[19px] font-bold">{title}</h2>
        <p className="mt-1.5 text-[13px] text-[#B4B9C4]">{subtitle}</p>
      </div>
      <div className="mt-6 flex items-end justify-between">
        <span className="text-[13px] text-[#B4B9C4]">進行状況</span>
        <span className="font-mono text-[24px] leading-none" aria-live="polite">{Math.round(progress)}%</span>
      </div>
      <div className="mt-2 h-2 rounded-full bg-[#2A2E37] overflow-hidden" role="progressbar" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full rounded-full bg-[#6F4CFF] transition-all duration-500" style={{ width: `${progress}%` }} />
      </div>
      <ol className="mt-4 flex flex-col gap-3">
        {steps.map((label, i) => {
          const state = i < stage ? 'done' : i === stage ? 'now' : 'todo'
          return (
            <li key={label} className={`flex items-center gap-2.5 text-sm ${state === 'todo' ? 'text-[#B4B9C4]' : ''}`}>
              {state === 'done'
                ? <span className="w-[22px] h-[22px] rounded-full bg-[#5BE3A0] text-[#0E0F13] inline-flex items-center justify-center"><Check className="w-3 h-3" strokeWidth={3} aria-hidden /></span>
                : state === 'now'
                  ? <span className="w-[22px] h-[22px] rounded-full border-2 border-[#9A87FF] inline-flex items-center justify-center"><span className="w-2 h-2 rounded-full bg-[#9A87FF]" /></span>
                  : <span className="w-[22px] h-[22px] rounded-full border-2 border-[#3A3F4B]" />}
              <span>{label}</span>
              <span className="sr-only">{state === 'done' ? '（完了）' : state === 'now' ? '（実行中）' : '（待機中）'}</span>
            </li>
          )
        })}
      </ol>
      <div className="mt-5 flex justify-center">
        <button type="button" onClick={onCancel} className="h-10 px-5 rounded-lg border border-[#2A2E37] bg-[#16181D] text-sm font-medium whitespace-nowrap hover:bg-[#262A33] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9A87FF]">中止する</button>
      </div>
    </Modal>
  )
}
