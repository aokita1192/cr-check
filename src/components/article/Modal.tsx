'use client'

import { useEffect, useRef } from 'react'

const FOCUSABLE = 'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])'

/** 中央に出すダイアログ。Escで閉じる・フォーカスを内側に閉じ込める・閉じたら元のボタンへ戻す。 */
export default function Modal({ children, onClose, labelledBy, className = '', closeOnEsc = true }: {
  children: React.ReactNode; onClose?: () => void; labelledBy: string; className?: string; closeOnEsc?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  useEffect(() => { onCloseRef.current = onClose })

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    const root = ref.current!
    const items = () => [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(e => e.offsetParent !== null)
    ;(items()[0] ?? root).focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && closeOnEsc) { e.stopPropagation(); onCloseRef.current?.(); return }
      if (e.key !== 'Tab') return
      const list = items()
      if (!list.length) { e.preventDefault(); return }
      const first = list[0], last = list[list.length - 1]
      if (!root.contains(document.activeElement)) { e.preventDefault(); first.focus() }
      else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKey, true)
    return () => { document.removeEventListener('keydown', onKey, true); prev?.focus?.() }
  }, [closeOnEsc])

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#05060A]/70 p-4">
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={labelledBy} tabIndex={-1}
        className={`bg-[#16181D] border border-[#2A2E37] rounded-2xl shadow-2xl text-[#ECEEF2] outline-none ${className}`}>
        {children}
      </div>
    </div>
  )
}
