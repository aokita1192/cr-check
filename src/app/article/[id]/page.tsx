'use client'

import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { AlertCircle, ClipboardList, Check, Columns2, Copy, FileText, Home, Loader2, ScanLine, Sparkles } from 'lucide-react'
import UserMenu from '@/components/UserMenu'
import ArticleBody, { type Mark, type RegionMark, type Selection1 } from '@/components/article/ArticleBody'
import ScreenshotBody from '@/components/article/ScreenshotBody'
import CommentCard from '@/components/article/CommentCard'
import ProgressDialog from '@/components/article/ProgressDialog'
import AiResultDialog from '@/components/article/AiResultDialog'
import Modal from '@/components/article/Modal'
import { locateSegments } from '@/lib/article/anchor'
import { numberComments } from '@/lib/article/numbering'
import { api, type ReviewData } from '@/lib/article/client-types'
import type { AiRun, Comment } from '@/lib/article/types'

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9A87FF]'
const NO_NEW = '新しい指摘はありませんでした。前回の結果を表示しています。'

export default function ArticleReviewPage() {
  const { id } = useParams<{ id: string }>()
  const [data, setData] = useState<ReviewData | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [selectMode, setSelectMode] = useState(false)
  const [draft, setDraft] = useState<Selection1 | null>(null)
  const [draftText, setDraftText] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [flashId, setFlashId] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [hint, setHint] = useState<string | null>(null)
  const [popup, setPopup] = useState<{ notice?: string } | null>(null)
  const [running, setRunning] = useState<AiRun | null>(null)
  const [aiError, setAiError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [copied, setCopied] = useState<'url' | 'all' | null>(null)
  const [shotFailed, setShotFailed] = useState<string | null>(null)
  const onShotError = useCallback((reason: string) => setShotFailed(reason), [])
  const articleRef = useRef<HTMLDivElement>(null)
  // 共有URLで開いた外部の人（ログインなし）は、閲覧とコメント操作だけ。AI判定などは社内ログインのみ
  const member = useSyncExternalStore(() => () => {}, () => /(?:^|; )user_email=/.test(document.cookie), () => false)
  const prevFindingCount = useRef(0)

  const reload = useCallback(async () => {
    try { setData(await api<ReviewData>(`/api/article-check/reviews/${id}`)) }
    catch (e) { setLoadError(e instanceof Error ? e.message : '読み込みに失敗しました') }
  }, [id])
  useEffect(() => { void reload() }, [reload])

  // 途中で開き直した場合も、実行中の判定を拾って進行画面を出す
  useEffect(() => { if (member && data?.run?.status === 'running' && !running) setRunning(data.run) }, [data, running, member])

  // 進行はポーリングで読む
  useEffect(() => {
    if (!running) return
    const t = setInterval(async () => {
      try {
        const { run } = await api<{ run: AiRun }>(`/api/article-check/reviews/${id}/runs/${running.id}`)
        if (run.status === 'running') { setRunning(run); return }
        clearInterval(t)
        setRunning(null)
        if (run.status === 'failed') { setAiError(run.error ?? '判定に失敗しました。もう一度お試しください'); return }
        if (run.status === 'cancelled') return
        await reload()
        setPopup({ notice: prevFindingCount.current > 0 && run.findings.length === prevFindingCount.current ? NO_NEW : undefined })
      } catch { /* 一時的な通信エラーは次の周期で再試行 */ }
    }, 700)
    return () => clearInterval(t)
  }, [running, id, reload])

  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3200); return () => clearTimeout(t) }, [toast])
  useEffect(() => { if (!hint) return; const t = setTimeout(() => setHint(null), 4000); return () => clearTimeout(t) }, [hint])

  const comments = useMemo(() => data?.comments ?? [], [data])
  const numbers = useMemo(() => numberComments(comments), [comments])
  const sorted = useMemo(() => [...comments].sort((a, b) => (numbers.get(a.id)! - numbers.get(b.id)!)), [comments, numbers])
  const located = useMemo(() => {
    const m = new Map<string, ReturnType<typeof locateSegments>>()
    if (data) for (const c of comments) m.set(c.id, locateSegments(data.first.paragraphs, c.quote, c.anchor))
    return m
  }, [data, comments])
  // 四角形の指摘は枠で、AIの指摘（と旧形式の文字の指摘）は下線で表示する
  const regionsAll: RegionMark[] = useMemo(() => comments.flatMap(c =>
    c.anchor.region && (shotFailed ? !c.anchor.region.shot : true) ? [{ id: c.id, number: numbers.get(c.id)!, source: c.source, region: c.anchor.region }] : []), [comments, numbers, shotFailed])
  const regions = regionsAll
  const marks: Mark[] = useMemo(() => comments.filter(c => !c.anchor.region).flatMap(c => {
    const segs = located.get(c.id)
    return (segs ?? []).map((l, i) => ({ id: c.id, number: numbers.get(c.id)!, source: c.source, paragraphId: l.paragraphId, start: l.start, end: l.end, first: i === 0 }))
  }), [comments, located, numbers])

  const focusComment = useCallback((cid: string, scrollCard = false) => {
    setSelectedId(cid)
    setFlashId(cid)
    setTimeout(() => setFlashId(f => (f === cid ? null : f)), 2000)
    requestAnimationFrame(() => {
      articleRef.current?.querySelector(`mark[data-cid="${CSS.escape(cid)}"], .rgn[data-cid="${CSS.escape(cid)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      if (scrollCard) document.querySelector(`[data-testid="comment-card"][data-cid="${CSS.escape(cid)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    })
  }, [])

  const onSelect = useCallback((s: Selection1) => { setDraft(s); setDraftText(''); setFormError(null); setHint(null) }, [])

  const addDraft = async () => {
    if (!draft || !draftText.trim()) return
    try {
      const { comment } = await api<{ comment: Comment }>(`/api/article-check/reviews/${id}/comments`, {
        method: 'POST', body: JSON.stringify({ text: draftText, segments: draft.segments.map(({ paragraphId, start, end }) => ({ paragraphId, start, end })), region: draft.region }),
      })
      setDraft(null); setDraftText(''); setSelectMode(false)
      await reload()
      focusComment(comment.id, true)
    } catch (e) { setFormError(e instanceof Error ? e.message : '追加に失敗しました') }
  }

  const toggle = async (c: Comment) => {
    const { comment } = await api<{ comment: Comment }>(`/api/article-check/reviews/${id}/comments/${c.id}`, { method: 'PATCH' })
    setData(d => d && { ...d, comments: d.comments.map(x => (x.id === c.id ? comment : x)) })
  }
  const remove = async (c: Comment) => {
    await api(`/api/article-check/reviews/${id}/comments/${c.id}`, { method: 'DELETE' })
    if (selectedId === c.id) setSelectedId(null)
    await reload()
  }

  const startAi = async () => {
    setAiError(null)
    prevFindingCount.current = data?.run?.findings.length ?? 0
    try {
      const { run } = await api<{ run: AiRun }>(`/api/article-check/reviews/${id}/runs`, { method: 'POST' })
      setRunning(run)
    } catch (e) { setAiError(e instanceof Error ? e.message : '判定に失敗しました。もう一度お試しください') }
  }
  const cancelAi = async () => {
    if (running) await api(`/api/article-check/reviews/${id}/runs/${running.id}/cancel`, { method: 'POST' }).catch(() => {})
    setRunning(null)
  }

  const addAdopted = async (edits: { key: string; decision: 'adopt' | 'reject'; editedText: string }[]) => {
    if (!data?.run) return
    setAdding(true)
    try {
      const r = await api<{ added: Comment[] }>(`/api/article-check/reviews/${id}/runs/${data.run.id}/add`, { method: 'POST', body: JSON.stringify({ edits }) })
      setPopup(null)
      await reload()
      if (r.added.length) { setToast(`${r.added.length}件を修正コメントに追加しました`); focusComment(r.added[0].id, true) }
    } catch (e) { setAiError(e instanceof Error ? e.message : '追加に失敗しました') }
    finally { setAdding(false) }
  }

  const copy = async (what: 'url' | 'all') => {
    const text = what === 'url' ? location.href
      : sorted.map(c => `${numbers.get(c.id)}. 「${c.quote}」\n${c.text}`).join('\n\n')
    await navigator.clipboard.writeText(text).catch(() => {})
    setCopied(what); setTimeout(() => setCopied(null), 2000)
  }

  if (loadError) return (
    <div className="min-h-screen bg-[#0E0F13] text-[#ECEEF2] flex flex-col items-center justify-center gap-4 p-6">
      <AlertCircle className="w-8 h-8 text-[#FF8A8A]" aria-hidden />
      <p role="alert" className="text-[#FF9A9A]">{loadError}</p>
      <Link href="/" className="h-11 px-5 rounded-[10px] border border-[#2A2E37] bg-[#1D2027] inline-flex items-center text-sm">ホームへ戻る</Link>
    </div>
  )
  if (!data) return <div className="min-h-screen bg-[#0E0F13] text-[#B4B9C4] flex items-center justify-center gap-2"><Loader2 className="w-5 h-5 animate-spin" aria-hidden />読み込み中...</div>

  const u = new URL(data.review.url)
  const open = comments.filter(c => c.status !== 'done').length
  const findings = data.run?.findings ?? []
  const addedCount = findings.filter(f => f.addedCommentId && numbers.has(f.addedCommentId)).length
  const hasFindings = member && findings.length > 0

  return (
    <div className="h-screen min-w-[1180px] bg-[#0E0F13] text-[#ECEEF2] flex flex-col overflow-hidden">
      <header className="h-14 shrink-0 px-5 flex items-center gap-3 border-b border-[#2A2E37] bg-[#0E0F13]">
        {member && <Link href="/" aria-label="ホーム" className={`w-9 h-9 rounded-lg border border-[#2A2E37] bg-[#16181D] inline-flex items-center justify-center hover:bg-[#262A33] ${FOCUS}`}><Home className="w-5 h-5" aria-hidden /></Link>}
        <FileText className="w-5 h-5 text-[#A794FF] ml-1" aria-hidden />
        <h1 className="text-lg font-bold whitespace-nowrap">記事レビュー</h1>
        <span className="text-[#8F95A3]">/</span>
        <span className="text-sm text-[#B4B9C4] truncate min-w-0">{u.host}{u.pathname}</span>
        <div className="ml-auto flex items-center gap-3 shrink-0">
          <button type="button" onClick={() => copy('url')} className={`h-9 px-3.5 rounded-lg border border-[#2A2E37] bg-[#16181D] text-sm inline-flex items-center gap-2 whitespace-nowrap hover:bg-[#262A33] ${FOCUS}`}>
            {copied === 'url' ? <Check className="w-4 h-4 text-[#5BE3A0]" aria-hidden /> : <Copy className="w-4 h-4" aria-hidden />}{copied === 'url' ? 'コピーしました' : 'レビューURLをコピー'}
          </button>
          {member && <Link href={`/article/${id}/compare`} className={`h-9 px-3.5 rounded-lg border border-[#6F4CFF] bg-[#6F4CFF]/10 text-[#C3B6FF] text-sm inline-flex items-center gap-2 whitespace-nowrap hover:bg-[#6F4CFF]/20 ${FOCUS}`}><Columns2 className="w-4 h-4" aria-hidden />修正済みと見比べる</Link>}
          {member && <UserMenu />}
        </div>
      </header>

      <div className="flex-1 min-h-0 flex">
        <div className="flex-1 min-w-0 flex flex-col relative">
          <div className="flex-1 min-h-0 overflow-y-auto bg-[#E9ECEF]" data-testid="article-scroll">
            {selectMode && !draft && <div className="sticky top-4 z-10 flex justify-center pointer-events-none"><span className="h-8 px-3.5 rounded-full bg-[#2B2100] border border-[#FFB020] text-[#FFB020] text-[13px] font-bold inline-flex items-center">ドラッグして指摘エリアを囲む</span></div>}
            <div ref={articleRef} className={`max-w-[1000px] mx-auto bg-white min-h-full ${shotFailed ? 'px-10 py-10' : ''}`}>
              {shotFailed && <div role="alert" className="bg-[#FFF4E0] text-[#7A4B00] text-sm px-5 py-3 flex items-center gap-3"><span className="min-w-0">{shotFailed}。テキスト表示に切り替えています（デザインが崩れる場合があります）。</span><button type="button" onClick={() => location.reload()} className="shrink-0 h-8 px-3 rounded-md border border-[#C98A1A] font-bold">再読み込み</button></div>}
              {shotFailed
                ? <ArticleBody html={data.first.html} marks={marks} regions={regions} selectMode={selectMode} onSelect={onSelect} selectedId={selectedId} flashId={flashId} badges="inline" />
                : <ScreenshotBody reviewId={id} regions={regions.filter(r => r.region.shot)} texts={comments.filter(c => !c.anchor.region).map(c => ({ id: c.id, number: numbers.get(c.id)!, source: c.source, quote: c.quote }))} selectMode={selectMode} onSelect={onSelect} selectedId={selectedId} flashId={flashId} onError={onShotError} />}
            </div>
          </div>
          {(toast || hint) && (
            <div role="status" className={`absolute left-1/2 -translate-x-1/2 bottom-[88px] px-5 h-10 rounded-full inline-flex items-center text-sm font-bold shadow-xl ${hint ? 'bg-[#3A1414] text-[#FFB4B4] border border-[#FF8A8A]/50' : 'bg-[#F1F3F5] text-[#16181D]'}`}>{hint ?? toast}</div>
          )}
          <div className="h-16 shrink-0 px-6 flex items-center gap-2.5 border-t border-[#2A2E37] bg-[#0E0F13]">
            <p className="text-[13px] text-[#B4B9C4] mr-auto">{selectMode ? '記事の上をドラッグして、指摘エリアを四角形で囲んでください' : '「範囲選択」をオンにして、記事の上をドラッグすると指摘エリアを指定できます'}</p>
            {hasFindings && (
              <button type="button" onClick={() => setPopup({})} className={`h-11 px-4 rounded-lg border border-[#6F4CFF] bg-[#6F4CFF]/10 text-[#C3B6FF] text-sm font-bold inline-flex items-center gap-2 whitespace-nowrap hover:bg-[#6F4CFF]/20 ${FOCUS}`}>
                <Sparkles className="w-4 h-4" aria-hidden />AI判定の結果<span className="min-w-6 h-6 px-1.5 rounded-full bg-[#6F4CFF] text-white text-xs inline-flex items-center justify-center">{findings.length}</span>
              </button>
            )}
            <button type="button" aria-pressed={selectMode} onClick={() => { setSelectMode(v => !v); setDraft(null); setHint(null) }}
              className={`h-11 px-4 rounded-lg border text-sm font-bold inline-flex items-center gap-2 whitespace-nowrap ${FOCUS} ${selectMode ? 'border-[#FFB020] bg-[#FFB020]/10 text-[#FFB020]' : 'border-[#2A2E37] bg-[#16181D] hover:bg-[#262A33]'}`}>
              <ScanLine className="w-[18px] h-[18px]" aria-hidden />{selectMode ? '範囲選択中' : '範囲選択'}
            </button>
            {member && <button type="button" onClick={startAi} disabled={!!running} className={`h-11 px-5 rounded-lg bg-[#6F4CFF] text-white text-sm font-bold inline-flex items-center gap-2 whitespace-nowrap hover:bg-[#7F60FF] disabled:opacity-60 ${FOCUS}`}><Sparkles className="w-4 h-4" aria-hidden />AI判定</button>}
          </div>
        </div>

        <aside className="w-[380px] shrink-0 flex flex-col border-l border-[#2A2E37] bg-[#16181D]">
          <div className="h-14 shrink-0 px-5 flex items-center gap-2.5 border-b border-[#2A2E37]">
            <h2 className="text-[17px] font-bold">修正コメント</h2>
            <span className="min-w-[22px] h-[22px] px-1.5 rounded-full bg-[#6F4CFF] text-white text-xs font-bold inline-flex items-center justify-center" data-testid="comment-count">{comments.length}</span>
            <span className="ml-auto text-[13px] text-[#B4B9C4]">未対応 {open} 件</span>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto p-4 flex flex-col gap-3.5">
            {hasFindings && (
              <button type="button" onClick={() => setPopup({})} className={`h-10 shrink-0 rounded-lg border border-dashed border-[#6F4CFF] bg-[#6F4CFF]/10 text-[#C3B6FF] text-[13px] font-bold inline-flex items-center justify-center gap-2 hover:bg-[#6F4CFF]/20 ${FOCUS}`}>
                <Sparkles className="w-4 h-4" aria-hidden />AI判定の結果を開く（追加済み {addedCount} / {findings.length}件）
              </button>
            )}
            {draft && (
              <div className="p-3.5 rounded-xl border border-[#FFB020] bg-[#FFB020]/[.06] flex flex-col gap-2.5" data-testid="draft">
                <p className="text-sm text-[#B4B9C4]">囲んだ範囲にコメント</p>
                <p className="pl-3 border-l-[3px] border-[#FFB020] text-sm whitespace-pre-line line-clamp-4">「{draft.quote}」</p>
                <label htmlFor="draft-text" className="text-sm text-[#B4B9C4]">指摘内容</label>
                <textarea id="draft-text" autoFocus rows={3} value={draftText} onChange={e => setDraftText(e.target.value)} placeholder="例：注釈が必要です。"
                  className={`w-full rounded-[10px] bg-[#0E0F13] border border-[#2A2E37] px-4 py-3 text-[15px] placeholder:text-[#8F95A3] resize-none ${FOCUS}`} />
                {formError && <p role="alert" className="text-sm text-[#FF9A9A]">{formError}</p>}
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setDraft(null)} className={`h-9 px-3.5 rounded-lg bg-[#1D2027] border border-[#2A2E37] text-[13px] font-medium whitespace-nowrap ${FOCUS}`}>キャンセル</button>
                  <button type="button" onClick={addDraft} disabled={!draftText.trim()} className={`h-9 px-3.5 rounded-lg text-[13px] font-bold whitespace-nowrap ${FOCUS} ${draftText.trim() ? 'bg-[#FFB020] text-[#1A1200] hover:bg-[#FFC04D]' : 'bg-[#8A6A1A] text-[#1A1200]/70 cursor-not-allowed'}`}>コメントを追加</button>
                </div>
              </div>
            )}
            {sorted.length === 0 && !draft && <p className="text-sm text-[#8F95A3] text-center mt-8">コメントはまだありません</p>}
            {sorted.map(c => (
              <CommentCard key={c.id} c={c} n={numbers.get(c.id)!} selected={selectedId === c.id} located={!!located.get(c.id)}
                onSelect={() => focusComment(c.id)} onToggle={() => toggle(c)} onDelete={() => remove(c)} />
            ))}
          </div>
          <div className="shrink-0 p-4 border-t border-[#2A2E37]">
            <button type="button" onClick={() => copy('all')} disabled={comments.length === 0}
              className={`w-full h-11 rounded-lg border border-[#2A2E37] bg-[#1D2027] text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap hover:bg-[#262A33] disabled:opacity-40 disabled:cursor-not-allowed ${FOCUS}`}>
              {copied === 'all' ? <Check className="w-4 h-4 text-[#5BE3A0]" aria-hidden /> : <ClipboardList className="w-4 h-4" aria-hidden />}{copied === 'all' ? 'コピーしました' : '修正指示をまとめてコピー'}
            </button>
          </div>
        </aside>
      </div>

      {running && <ProgressDialog title="AIが記事を確認しています" subtitle="修正が必要な箇所を探しています。" steps={['記事の本文を読み込み', 'レギュレーションと照合', '指摘をまとめる']} progress={running.progress} stage={running.stage} onCancel={cancelAi} />}
      {popup && hasFindings && (
        <AiResultDialog key={findings.map(f => f.key + (f.addedCommentId ?? '')).join('|')} findings={findings} notice={popup.notice} adding={adding}
          numberOf={cid => numbers.get(cid)} onClose={() => setPopup(null)} onAdd={addAdopted} />
      )}
      {popup && !hasFindings && (
        <Modal labelledBy="no-find" onClose={() => setPopup(null)} className="w-[460px] p-8">
          <h2 id="no-find" className="text-lg font-bold">AI判定の結果</h2>
          <p className="mt-3 text-sm text-[#B4B9C4]">指摘はありませんでした。</p>
          <div className="mt-6 flex justify-end"><button type="button" onClick={() => setPopup(null)} className={`h-11 px-5 rounded-[10px] border border-[#2A2E37] bg-[#1D2027] text-sm ${FOCUS}`}>閉じる</button></div>
        </Modal>
      )}
      {aiError && (
        <Modal labelledBy="ai-err" onClose={() => setAiError(null)} className="w-[460px] p-8">
          <h2 id="ai-err" className="text-lg font-bold inline-flex items-center gap-2"><AlertCircle className="w-5 h-5 text-[#FF8A8A]" aria-hidden />AI判定</h2>
          <p role="alert" className="mt-3 text-sm text-[#FF9A9A] whitespace-pre-line break-words">{aiError}</p>
          <div className="mt-6 flex justify-end gap-3">
            <button type="button" onClick={() => setAiError(null)} className={`h-11 px-5 rounded-[10px] border border-[#2A2E37] bg-[#1D2027] text-sm whitespace-nowrap ${FOCUS}`}>閉じる</button>
            <button type="button" onClick={startAi} className={`h-11 px-5 rounded-[10px] bg-[#6F4CFF] text-white text-sm font-bold whitespace-nowrap ${FOCUS}`}>もう一度試す</button>
          </div>
        </Modal>
      )}
    </div>
  )
}
