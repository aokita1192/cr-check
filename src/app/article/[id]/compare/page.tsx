'use client'

import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, ArrowLeft, Check, ClipboardList, FileText, Home, Loader2, RefreshCw, Sparkles } from 'lucide-react'
import UserMenu from '@/components/UserMenu'
import ArticleBody, { type Mark, type RegionMark } from '@/components/article/ArticleBody'
import CommentCard from '@/components/article/CommentCard'
import ProgressDialog from '@/components/article/ProgressDialog'
import { locateSegments } from '@/lib/article/anchor'
import { diffRanges, mapParagraphs } from '@/lib/article/compare'
import { numberComments } from '@/lib/article/numbering'
import { api, fmtDate, type ReviewData } from '@/lib/article/client-types'
import type { Comment, Snapshot } from '@/lib/article/types'

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9A87FF]'

export default function ComparePage() {
  const { id } = useParams<{ id: string }>()
  const [data, setData] = useState<ReviewData | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [flashId, setFlashId] = useState<string | null>(null)
  const [diffOn, setDiffOn] = useState(true)
  const [refetching, setRefetching] = useState(false)
  const [checking, setChecking] = useState<{ progress: number; stage: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const leftRef = useRef<HTMLDivElement>(null)
  const rightRef = useRef<HTMLDivElement>(null)
  const syncing = useRef<'l' | 'r' | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const autoFetched = useRef(false)

  const reload = useCallback(async () => {
    try { setData(await api<ReviewData>(`/api/article-check/reviews/${id}`)) }
    catch (e) { setLoadError(e instanceof Error ? e.message : '読み込みに失敗しました') }
  }, [id])
  useEffect(() => { void reload() }, [reload])

  const doRefetch = useCallback(async () => {
    setRefetching(true); setError(null)
    try { await api(`/api/article-check/reviews/${id}/refetch`, { method: 'POST' }); await reload() }
    catch (e) { setError(e instanceof Error ? e.message : '記事を取得できませんでした') }
    finally { setRefetching(false) }
  }, [id, reload])

  // 初めて開いたときは、最新の記事を自動で取得する
  useEffect(() => {
    if (data && !data.latestRefetch && !autoFetched.current) { autoFetched.current = true; void doRefetch() }
  }, [data, doRefetch])

  const before = data?.first ?? null
  const after: Snapshot | null = data?.latestRefetch ?? null
  const comments = useMemo(() => data?.comments ?? [], [data])
  const numbers = useMemo(() => numberComments(comments), [comments])
  const sorted = useMemo(() => [...comments].sort((a, b) => numbers.get(a.id)! - numbers.get(b.id)!), [comments, numbers])
  const pmap = useMemo(() => (before && after ? mapParagraphs(before.paragraphs, after.paragraphs) : new Map<string, string>()), [before, after])

  const locs = useMemo(() => {
    const m = new Map<string, { before: ReturnType<typeof locateSegments>; afterPid: string | null }>()
    if (before) for (const c of comments) {
      const l = locateSegments(before.paragraphs, c.quote, c.anchor)
      m.set(c.id, { before: l, afterPid: pmap.get(l?.[0].paragraphId ?? c.anchor.paragraphId) ?? null })
    }
    return m
  }, [before, comments, pmap])

  const leftMarks: Mark[] = useMemo(() => comments.flatMap(c => {
    // 四角形の指摘は、文章に下線を引かず、左の余白のピンと枠だけで示す
    if (c.anchor.region) return [{ id: c.id, number: numbers.get(c.id)!, source: c.source, paragraphId: c.anchor.region.paragraphId, start: 0, end: 0, first: true }]
    const segs = locs.get(c.id)?.before
    return (segs ?? []).map((l, i) => ({ id: c.id, number: numbers.get(c.id)!, source: c.source, paragraphId: l.paragraphId, start: l.start, end: l.end, first: i === 0 }))
  }), [comments, locs, numbers])

  const leftRegions: RegionMark[] = useMemo(() => comments.flatMap(c =>
    c.anchor.region ? [{ id: c.id, number: numbers.get(c.id)!, source: c.source, region: c.anchor.region }] : []), [comments, numbers])

  // 右の記事：指摘位置の状態ピン（段落の先頭に出す）。同じ段落に複数あれば順に並べる
  const rightMarks: Mark[] = useMemo(() => comments.flatMap(c => {
    const pid = locs.get(c.id)?.afterPid
    if (!pid || !after) return []
    return [{ id: c.id, number: numbers.get(c.id)!, source: c.source, paragraphId: pid, start: 0, end: 0, pin: c.status === 'open' ? 'open' as const : c.status }]
  }), [comments, locs, numbers, after])

  const diff = useMemo(() => {
    if (!diffOn || !before || !after) return undefined
    const out: Record<string, { start: number; end: number }[]> = {}
    for (const b of before.paragraphs) {
      const apid = pmap.get(b.id)
      const a = after.paragraphs.find(p => p.id === apid)
      if (a && a.text !== b.text) out[a.id] = diffRanges(b.text, a.text)
    }
    // 修正前に対応がない段落は、段落ごと追加として示す
    const mapped = new Set(pmap.values())
    for (const a of after.paragraphs) if (!mapped.has(a.id) && a.text.trim()) out[a.id] = [{ start: 0, end: a.text.length }]
    return out
  }, [diffOn, before, after, pmap])

  /* 左右のスクロール同期：ピクセルではなく、指摘箇所の段落で位置を合わせる */
  const paraTop = (root: HTMLElement, pid: string) => {
    const el = root.querySelector<HTMLElement>(`[data-pid="${CSS.escape(pid)}"]`)
    return el ? el.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop : null
  }
  const syncFrom = useCallback((side: 'l' | 'r') => {
    if (!before || !after || syncing.current === (side === 'l' ? 'r' : 'l')) { syncing.current = null; return }
    const src = (side === 'l' ? leftRef : rightRef).current, dst = (side === 'l' ? rightRef : leftRef).current
    if (!src || !dst) return
    const pairs = side === 'l' ? [...pmap.entries()] : [...pmap.entries()].map(([b, a]) => [a, b] as const)
    // 画面の上端にいちばん近い（上端より上にある最後の）対応段落を基準にする
    let best: { s: number; d: number } | null = null
    for (const [sp, dp] of pairs) {
      const st = paraTop(src, sp), dt = paraTop(dst, dp)
      if (st === null || dt === null) continue
      if (st <= src.scrollTop + 4 || !best) best = { s: st, d: dt }
      if (st > src.scrollTop + 4) break
    }
    if (!best) return
    const target = best.d + (src.scrollTop - best.s)
    if (Math.abs(dst.scrollTop - target) > 2) { syncing.current = side; dst.scrollTop = target }
  }, [before, after, pmap])

  const focusComment = useCallback((cid: string) => {
    setSelectedId(cid); setFlashId(cid)
    setTimeout(() => setFlashId(f => (f === cid ? null : f)), 2000)
    const l = locs.get(cid)
    requestAnimationFrame(() => {
      const put = (root: HTMLElement | null, pid: string | null | undefined) => {
        if (!root || !pid) return
        const t = paraTop(root, pid)
        if (t !== null) root.scrollTo({ top: Math.max(0, t - 120), behavior: 'smooth' })
      }
      syncing.current = 'l' // 同期スクロールの連鎖を抑える
      put(leftRef.current, l?.before?.[0].paragraphId)
      put(rightRef.current, l?.afterPid)
      setTimeout(() => { syncing.current = null }, 700)
    })
  }, [locs])

  const toggle = async (c: Comment) => {
    const { comment } = await api<{ comment: Comment }>(`/api/article-check/reviews/${id}/comments/${c.id}`, { method: 'PATCH' })
    setData(d => d && { ...d, comments: d.comments.map(x => (x.id === c.id ? comment : x)) })
  }

  const runCheck = async () => {
    setError(null)
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setChecking({ progress: 6, stage: 0 })
    // 実際の進行は取得できないため、完了までなだらかに進める（90%で待機）
    const t = setInterval(() => setChecking(s => s && { progress: Math.min(90, s.progress + 4), stage: s.progress > 60 ? 2 : s.progress > 20 ? 1 : 0 }), 700)
    try {
      await api(`/api/article-check/reviews/${id}/check-fixes`, { method: 'POST', signal: ctrl.signal })
      setChecking(s => s && { progress: 100, stage: 2 })
      await reload()
    } catch (e) {
      if (!ctrl.signal.aborted) setError(e instanceof Error ? e.message : '判定に失敗しました。もう一度お試しください')
    } finally { clearInterval(t); setChecking(null); abortRef.current = null }
  }

  const copyUnfixed = async () => {
    const text = sorted.filter(c => c.status !== 'done').map(c => `${numbers.get(c.id)}. 「${c.quote}」\n${c.text}`).join('\n\n')
    await navigator.clipboard.writeText(text).catch(() => {})
    setCopied(true); setTimeout(() => setCopied(false), 2000)
  }

  if (loadError) return (
    <div className="min-h-screen bg-[#0E0F13] text-[#ECEEF2] flex flex-col items-center justify-center gap-4 p-6">
      <AlertCircle className="w-8 h-8 text-[#FF8A8A]" aria-hidden /><p role="alert" className="text-[#FF9A9A]">{loadError}</p>
      <Link href="/" className="h-11 px-5 rounded-[10px] border border-[#2A2E37] bg-[#1D2027] inline-flex items-center text-sm">ホームへ戻る</Link>
    </div>
  )
  if (!data || !before) return <div className="min-h-screen bg-[#0E0F13] text-[#B4B9C4] flex items-center justify-center gap-2"><Loader2 className="w-5 h-5 animate-spin" aria-hidden />読み込み中...</div>

  const doneCount = comments.filter(c => c.status === 'done').length
  const reopenCount = comments.filter(c => c.status === 'reopen').length
  const pct = comments.length ? (doneCount / comments.length) * 100 : 0

  return (
    <div className="h-screen min-w-[1180px] bg-[#0E0F13] text-[#ECEEF2] flex flex-col overflow-hidden">
      <header className="h-14 shrink-0 px-5 flex items-center gap-3 border-b border-[#2A2E37]">
        <Link href="/" aria-label="ホーム" className={`w-9 h-9 rounded-lg border border-[#2A2E37] bg-[#16181D] inline-flex items-center justify-center hover:bg-[#262A33] ${FOCUS}`}><Home className="w-5 h-5" aria-hidden /></Link>
        <FileText className="w-5 h-5 text-[#A794FF] ml-1" aria-hidden />
        <h1 className="text-lg font-bold whitespace-nowrap">記事レビュー</h1>
        <span className="text-[#8F95A3]">/</span>
        <span className="text-sm text-[#B4B9C4] whitespace-nowrap">修正前後の比較（2回目のチェック）</span>
        <div className="ml-auto flex items-center gap-3 shrink-0">
          <Link href={`/article/${id}`} className={`h-9 px-3.5 rounded-lg border border-[#2A2E37] bg-[#16181D] text-sm inline-flex items-center gap-2 whitespace-nowrap hover:bg-[#262A33] ${FOCUS}`}><ArrowLeft className="w-4 h-4" aria-hidden />1回目のレビューに戻る</Link>
          <UserMenu />
        </div>
      </header>

      <div className="flex-1 min-h-0 flex">
        <div className="flex-1 min-w-0 flex">
          <section className="flex-1 min-w-0 flex flex-col border-r border-[#2A2E37]" aria-label="修正前">
            <div className="h-11 shrink-0 px-4 flex items-center gap-2.5 border-b border-[#2A2E37] whitespace-nowrap">
              <b className="text-sm shrink-0">修正前</b>
              <span className="h-6 px-2.5 rounded-full border border-[#FFB020]/50 bg-[#FFB020]/10 text-[#FFB020] text-xs inline-flex items-center whitespace-nowrap shrink-0">コメントした記事</span>
              <span className="font-mono text-xs text-[#8F95A3] whitespace-nowrap shrink-0">{fmtDate(before.fetchedAt)}<span className="hidden min-[1360px]:inline"> 保存</span></span>
            </div>
            <div ref={leftRef} onScroll={() => syncFrom('l')} className="flex-1 min-h-0 overflow-y-auto bg-white" data-testid="scroll-before">
              <ArticleBody html={before.html} marks={leftMarks} regions={leftRegions} selectedId={selectedId} flashId={flashId} badges="both" compact className="px-6 py-5" />
            </div>
          </section>
          <section className="flex-1 min-w-0 flex flex-col" aria-label="修正後">
            <div className="h-11 shrink-0 px-4 flex items-center gap-2.5 border-b border-[#2A2E37] whitespace-nowrap">
              <b className="text-sm shrink-0">修正後</b>
              <span className="h-6 px-2.5 rounded-full border border-[#5BE3A0]/50 bg-[#5BE3A0]/10 text-[#5BE3A0] text-xs inline-flex items-center whitespace-nowrap shrink-0">最新の記事</span>
              {after && <span className="font-mono text-xs text-[#8F95A3] whitespace-nowrap shrink-0">{fmtDate(after.fetchedAt)}<span className="hidden min-[1360px]:inline"> 再取得</span></span>}
              <div className="ml-auto flex items-center gap-2.5 shrink-0">
                <label className="inline-flex items-center gap-2 text-xs text-[#B4B9C4] cursor-pointer whitespace-nowrap">
                  差分を表示
                  <button type="button" role="switch" aria-checked={diffOn} onClick={() => setDiffOn(v => !v)} aria-label="差分を表示"
                    className={`relative w-9 h-5 rounded-full transition-colors ${FOCUS} ${diffOn ? 'bg-[#5BE3A0]' : 'bg-[#3A3F4B]'}`}>
                    <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-all ${diffOn ? 'left-[18px]' : 'left-0.5'}`} />
                  </button>
                </label>
                <button type="button" onClick={doRefetch} disabled={refetching} className={`h-8 px-3 rounded-lg border border-[#2A2E37] bg-[#16181D] text-[13px] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 hover:bg-[#262A33] disabled:opacity-60 ${FOCUS}`}>
                  <RefreshCw className={`w-4 h-4 ${refetching ? 'animate-spin' : ''}`} aria-hidden />再取得
                </button>
              </div>
            </div>
            <div ref={rightRef} onScroll={() => syncFrom('r')} className="flex-1 min-h-0 overflow-y-auto bg-white" data-testid="scroll-after">
              {after
                ? <ArticleBody html={after.html} marks={rightMarks} selectedId={selectedId} highlight={false} badges="gutter" diff={diff} compact className="px-8 py-6" />
                : <div className="h-full flex items-center justify-center gap-2 text-[#5B6470]">{refetching ? <><Loader2 className="w-5 h-5 animate-spin" aria-hidden />最新の記事を取得しています...</> : '最新の記事がありません。「再取得」を押してください'}</div>}
            </div>
          </section>
        </div>

        <aside className="w-[360px] shrink-0 flex flex-col border-l border-[#2A2E37] bg-[#16181D]">
          <div className="shrink-0 px-5 pt-4 pb-4 border-b border-[#2A2E37]">
            <div className="flex items-center justify-between"><h2 className="text-[17px] font-bold">修正の確認</h2>
              <span className="text-[13px] text-[#B4B9C4]" data-testid="fixed-count">修正済み <b className="font-mono text-[#ECEEF2]">{doneCount}</b> / {comments.length} 件</span></div>
            <div className="mt-3 h-1.5 rounded-full bg-[#2A2E37] overflow-hidden" role="progressbar" aria-valuenow={doneCount} aria-valuemin={0} aria-valuemax={comments.length} aria-label="修正済みの進み具合"><div className="h-full bg-[#5BE3A0] transition-all" style={{ width: `${pct}%` }} /></div>
            <button type="button" onClick={runCheck} disabled={!after || !!checking || comments.length === 0} className={`mt-3.5 w-full h-11 rounded-lg bg-[#6F4CFF] text-white text-sm font-bold inline-flex items-center justify-center gap-2 whitespace-nowrap hover:bg-[#7F60FF] disabled:opacity-50 disabled:cursor-not-allowed ${FOCUS}`}><Sparkles className="w-4 h-4" aria-hidden />AIで修正を確認</button>
            {reopenCount > 0 && (
              <p role="alert" className="mt-3 p-3 rounded-lg border border-[#FF8A8A]/50 bg-[#FF8A8A]/10 text-[#FF9A9A] text-[13px] inline-flex gap-2 w-full"><AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden /><span>{reopenCount}件が直っていません。右側の記事で、赤い「!」の箇所を確認してください。</span></p>
            )}
            {error && <p role="alert" className="mt-3 text-[13px] text-[#FF9A9A]">{error}</p>}
            <p className="mt-3 text-xs text-[#8F95A3]">AIは、指摘した箇所だけを見直します。結果は手動で変更できます。</p>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto p-4 flex flex-col gap-3">
            {sorted.map(c => (
              <CommentCard key={c.id} c={c} n={numbers.get(c.id)!} selected={selectedId === c.id} located={!!locs.get(c.id)?.before} mode="compare" onSelect={() => focusComment(c.id)} onToggle={() => toggle(c)} />
            ))}
          </div>
          <div className="shrink-0 p-4 border-t border-[#2A2E37]">
            <button type="button" onClick={copyUnfixed} disabled={comments.every(c => c.status === 'done')} className={`w-full h-11 rounded-lg border border-[#2A2E37] bg-[#1D2027] text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap hover:bg-[#262A33] disabled:opacity-40 disabled:cursor-not-allowed ${FOCUS}`}>
              {copied ? <Check className="w-4 h-4 text-[#5BE3A0]" aria-hidden /> : <ClipboardList className="w-4 h-4" aria-hidden />}{copied ? 'コピーしました' : '未修正の指摘をまとめてコピー'}
            </button>
          </div>
        </aside>
      </div>

      {checking && <ProgressDialog title="AIが修正を確認しています" subtitle="指摘した箇所が直っているかを見ています。" steps={['指摘した箇所を読み込み', '修正後の記事と照合', '結果をまとめる']} progress={checking.progress} stage={checking.stage} onCancel={() => abortRef.current?.abort()} />}
    </div>
  )
}
