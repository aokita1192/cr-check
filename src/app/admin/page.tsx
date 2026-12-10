'use client'

import { useState, useEffect, useMemo } from 'react'
import Link from 'next/link'
import { BarChart3, ArrowLeft, RefreshCw, ChevronDown, ChevronRight } from 'lucide-react'

type Log = {
  id: string; user_email: string; action: string; cost_usd: number
  created_at: string; input_tokens: number; output_tokens: number
}
type Preset = '7d' | '30d' | 'all' | 'custom'

const USD_JPY = 150
const ACTION_LABELS: Record<string, string> = {
  ai_detect: 'AI車種判定',
  ai_evidence_check: '根拠チェック',
  ai_annotation_check: '注釈チェック',
  project_create: 'プロジェクト作成',
  upload: '動画アップロード',
  video_view: '動画視聴',
}
const PAGE = 20

const dayOf = (iso: string) => iso.slice(0, 10)
const yen = (usd: number) => Math.round(usd * USD_JPY)
const n = (v: number) => v.toLocaleString()
const fmtDt = (iso: string) => {
  const d = new Date(iso)
  const p = (x: number) => String(x).padStart(2, '0')
  return `${d.getUTCFullYear()}/${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`
}
const addDays = (day: string, k: number) => {
  const d = new Date(day + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + k)
  return d.toISOString().slice(0, 10)
}
const eachDay = (start: string, end: string) => {
  const out: string[] = []
  for (let d = start; d <= end && out.length < 1000; d = addDays(d, 1)) out.push(d)
  return out
}

function Card({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <div className={`bg-white border border-[#E3E6EB] rounded-2xl ${className}`}>{children}</div>
}

function Kpi({ label, value, unit, sub, big }: { label: string; value: string; unit?: string; sub?: string; big?: boolean }) {
  return (
    <Card className={`p-4 ${big ? 'lg:flex-[0_0_22%]' : 'lg:flex-1'} min-w-0`}>
      <div className="text-[13px] text-[#454F63]">{label}</div>
      <div className={`font-bold text-[#1B2230] leading-snug ${big ? 'text-4xl' : 'text-2xl'}`}>
        {value}{unit && <span className="text-sm font-medium text-[#626B7F]"> {unit}</span>}
      </div>
      <div className="text-xs text-[#626B7F] min-h-4">{sub}</div>
    </Card>
  )
}

export default function AdminPage() {
  const [logs, setLogs] = useState<Log[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [loadedAt, setLoadedAt] = useState<Date | null>(null)
  const [preset, setPreset] = useState<Preset>('7d')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [showTable, setShowTable] = useState(false)
  const [limit, setLimit] = useState(PAGE)
  const [hover, setHover] = useState<number | null>(null)

  const apply = (p: Promise<Log[]>) =>
    p.then(l => { setLogs(l); setLoadedAt(new Date()); setError(null) })
      .catch(e => setError(e instanceof Error ? e.message : 'データ取得失敗'))
      .finally(() => setRefreshing(false))
  const fetchLogs = async (): Promise<Log[]> => {
    const res = await fetch('/api/admin/stats')
    if (!res.ok) throw new Error((await res.json()).error)
    return (await res.json()).logs
  }
  useEffect(() => { apply(fetchLogs()) }, [])
  const refresh = () => { setRefreshing(true); apply(fetchLogs()) }

  const today = new Date().toISOString().slice(0, 10)
  const minDay = useMemo(() => (logs?.length ? logs.reduce((m, l) => (l.created_at < m ? l.created_at : m), logs[0].created_at).slice(0, 10) : today), [logs, today])

  const [start, end] = useMemo<[string, string]>(() => {
    if (preset === '7d') return [addDays(today, -6), today]
    if (preset === '30d') return [addDays(today, -29), today]
    if (preset === 'custom' && from && to) return from <= to ? [from, to] : [to, from]
    return [minDay, today]
  }, [preset, from, to, today, minDay])

  const view = useMemo(() => {
    const rows = (logs ?? []).filter(l => { const d = dayOf(l.created_at); return d >= start && d <= end })
    const cost = rows.reduce((s, l) => s + l.cost_usd, 0)
    const inTok = rows.reduce((s, l) => s + l.input_tokens, 0)
    const outTok = rows.reduce((s, l) => s + l.output_tokens, 0)
    const users = new Set(rows.map(l => l.user_email).filter(Boolean))
    const costed = rows.filter(l => l.cost_usd > 0)

    const dayMap = new Map<string, { count: number; cost: number; inTok: number; outTok: number }>()
    for (const d of eachDay(start, end)) dayMap.set(d, { count: 0, cost: 0, inTok: 0, outTok: 0 })
    for (const l of rows) {
      const m = dayMap.get(dayOf(l.created_at))
      if (m) { m.count++; m.cost += l.cost_usd; m.inTok += l.input_tokens; m.outTok += l.output_tokens }
    }
    const daily = [...dayMap.entries()].map(([day, v]) => ({ day, ...v }))

    const um = new Map<string, { count: number; inTok: number; outTok: number; cost: number; lastAt: string }>()
    for (const l of rows) {
      if (!l.user_email) continue
      const u = um.get(l.user_email) ?? { count: 0, inTok: 0, outTok: 0, cost: 0, lastAt: l.created_at }
      u.count++; u.inTok += l.input_tokens; u.outTok += l.output_tokens; u.cost += l.cost_usd
      if (l.created_at > u.lastAt) u.lastAt = l.created_at
      um.set(l.user_email, u)
    }
    const byUser = [...um.entries()].map(([email, v]) => ({ email, ...v }))
      .sort((a, b) => b.count - a.count || b.cost - a.cost)
    const hist = rows.filter(l => l.user_email).sort((a, b) => b.created_at.localeCompare(a.created_at))

    return { rows, cost, inTok, outTok, users: users.size, costed: costed.length,
      avg: costed.length ? costed.reduce((s, l) => s + l.cost_usd, 0) / costed.length : 0, daily, byUser, hist }
  }, [logs, start, end])

  const csv = () => {
    const head = ['日時(UTC)', 'ユーザー', '機能', '入力Token', '出力Token', 'コスト(USD)']
    const lines = view.hist.map(l => [fmtDt(l.created_at), l.user_email, ACTION_LABELS[l.action] ?? l.action,
      l.input_tokens, l.output_tokens, l.cost_usd.toFixed(4)].join(','))
    const blob = new Blob(['﻿' + [head.join(','), ...lines].join('\n')], { type: 'text/csv' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `usage_${start.replaceAll('-', '')}_${end.replaceAll('-', '')}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  if (error) return <main className="min-h-screen bg-[#F5F6F8] flex items-center justify-center"><p className="text-red-600">{error}</p></main>
  if (!logs) return <main className="min-h-screen bg-[#F5F6F8] flex items-center justify-center"><RefreshCw className="w-6 h-6 text-violet-600 animate-spin" /></main>

  const totalIn = view.inTok
  const pct = (x: number) => (totalIn + view.outTok ? (x / (totalIn + view.outTok)) * 100 : 0)
  const maxYen = Math.max(...view.daily.map(d => yen(d.cost)), 1)
  const hd = hover != null ? view.daily[hover] : null

  return (
    <main className="min-h-screen bg-[#F5F6F8] text-[#1B2230]">
      <div className="max-w-6xl mx-auto p-6 space-y-5">
        <Card className="px-5 py-3 flex items-center gap-3">
          <Link href="/" className="text-[#626B7F] hover:text-[#1B2230]"><ArrowLeft className="w-5 h-5" /></Link>
          <BarChart3 className="w-5 h-5 text-violet-600" />
          <span className="font-bold text-sm">MOTA クリエイティブチェック</span>
        </Card>

        <div>
          <h1 className="text-2xl font-bold">利用状況ダッシュボード</h1>
          <p className="text-[#454F63] text-sm mt-1">AI判定の利用量とAPIコストを確認します。</p>
        </div>

        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-[#626B7F]">
            最終更新　{loadedAt && `${String(loadedAt.getUTCMonth() + 1).padStart(2, '0')}/${String(loadedAt.getUTCDate()).padStart(2, '0')} ${String(loadedAt.getUTCHours()).padStart(2, '0')}:${String(loadedAt.getUTCMinutes()).padStart(2, '0')}（UTC）`}
          </span>
          <button onClick={refresh} disabled={refreshing}
            className="flex items-center gap-1.5 px-4 py-2 bg-white border border-[#E3E6EB] rounded-lg text-sm hover:bg-zinc-50 disabled:opacity-50">
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />データ更新
          </button>
        </div>

        {/* 期間 */}
        <div className="space-y-2">
          <div className="text-sm text-[#454F63]">期間</div>
          <div className="flex flex-wrap items-center gap-2">
            {([['7d', '直近7日'], ['30d', '直近30日'], ['all', '全期間'], ['custom', '期間指定']] as const).map(([k, label]) => (
              <button key={k} onClick={() => { setPreset(k); if (k === 'custom' && !from) { setFrom(minDay); setTo(today) } setLimit(PAGE); setHover(null) }}
                className={`px-4 py-1.5 rounded-full text-sm border ${preset === k ? 'bg-violet-600 text-white border-violet-600' : 'bg-white border-[#E3E6EB] text-[#454F63] hover:bg-zinc-50'}`}>
                {label}
              </button>
            ))}
            {preset === 'custom' && (
              <div className="flex items-center gap-2 ml-2 text-sm">
                <input type="date" value={from} max={to || today} onChange={e => setFrom(e.target.value)} className="border border-[#E3E6EB] rounded-lg px-2 py-1 bg-white" />
                <span>〜</span>
                <input type="date" value={to} min={from} max={today} onChange={e => setTo(e.target.value)} className="border border-[#E3E6EB] rounded-lg px-2 py-1 bg-white" />
              </div>
            )}
          </div>
          <div className="text-xs text-[#626B7F]">{start.replaceAll('-', '/')} 〜 {end.replaceAll('-', '/')}　日付はUTC基準</div>
        </div>

        {view.rows.length === 0 ? (
          <Card className="p-6 text-sm text-[#626B7F]">選択期間にデータがありません。</Card>
        ) : (<>
          <div className="flex flex-col lg:flex-row gap-3">
            <Kpi big label="コスト合計" value={`$${view.cost.toFixed(2)}`} sub={`¥${yen(view.cost).toLocaleString()}相当`} />
            <Kpi label="利用回数" value={n(view.rows.length)} unit="回" />
            <Kpi label="1回あたり平均コスト" value={`¥${(view.avg * USD_JPY).toFixed(1)}`}
              sub={view.costed ? `${(view.avg * 100).toFixed(2)}¢ USD ／ 計上済み${view.costed}回で計算` : 'コスト計上済みの実行なし'} />
            <Kpi label="利用ユーザー数" value={n(view.users)} unit="名" />
          </div>

          {/* トークン */}
          <Card className="p-5">
            <div className="flex justify-between flex-wrap gap-2">
              <b className="text-lg">トークン使用量</b>
              <span className="text-sm text-[#454F63]">入力合計 <b>{n(view.inTok)}</b> ・ 出力 <b>{n(view.outTok)}</b> tokens</span>
            </div>
            <div className="flex gap-0.5 h-7 my-3" role="img" aria-label={`入力${pct(view.inTok).toFixed(1)}%、出力${pct(view.outTok).toFixed(1)}%`}>
              <div style={{ flex: Math.max(pct(view.inTok), 0.0001) }} className="bg-[#257DE0] rounded text-white text-xs font-bold flex items-center pl-2 min-w-0">{pct(view.inTok).toFixed(1)}%</div>
              <div style={{ flex: Math.max(pct(view.outTok), 0.0001) }} className="bg-[#F47230] rounded text-white text-xs font-bold flex items-center pl-2 min-w-0">{pct(view.outTok).toFixed(1)}%</div>
            </div>
            <div className="flex gap-10 text-sm">
              {[['#257DE0', '入力', view.inTok], ['#F47230', '出力', view.outTok]].map(([c, name, v]) => (
                <div key={name as string} className="flex gap-2 items-start">
                  <span className="w-3 h-3 rounded mt-1.5" style={{ background: c as string }} />
                  <div><div>{name}</div><div className="text-[#454F63]">{n(v as number)}</div></div>
                </div>
              ))}
            </div>
          </Card>

          {/* 日別コスト */}
          <div>
            <h2 className="text-2xl font-bold mb-2">日別コスト <span className="text-xs font-normal text-[#626B7F]">単位：円（バーにマウスを重ねると日別の利用が見えます）</span></h2>
            <Card className="p-4 relative">
              <div className="flex h-56">
                <div className="flex flex-col justify-between text-[10px] text-[#626B7F] pr-2 pb-14 text-right w-12 shrink-0">
                  <span>{maxYen.toLocaleString()}</span><span>{Math.round(maxYen / 2).toLocaleString()}</span><span>0</span>
                </div>
                <div className="flex-1 flex items-stretch gap-0.5 border-b border-[#E3E6EB] min-w-0" onMouseLeave={() => setHover(null)}>
                  {view.daily.map((d, i) => (
                    <div key={d.day} className="flex-1 min-w-0 flex flex-col relative" onMouseEnter={() => setHover(i)}>
                      <div className={`flex-1 flex items-end ${hover === i ? 'bg-violet-50' : ''}`}>
                        <div className="w-full bg-[#257DE0] rounded-t-sm" style={{ height: `${(yen(d.cost) / maxYen) * 100}%`, minHeight: d.count ? 2 : 0 }} />
                      </div>
                      {view.daily.length <= 31 && (
                        <div className="h-14 text-[10px] text-[#626B7F] [writing-mode:vertical-rl] rotate-180 self-center pt-1">{d.day}</div>
                      )}
                      {hover === i && hd && (
                        <div className={`absolute z-10 top-2 ${i > view.daily.length / 2 ? 'right-full mr-1' : 'left-full ml-1'} w-48 bg-[#1B2230] text-white text-xs rounded-lg p-3 shadow-lg pointer-events-none`}>
                          <div className="font-bold mb-1">{hd.day}</div>
                          <div className="flex justify-between"><span>利用回数</span><span>{n(hd.count)}回</span></div>
                          <div className="flex justify-between"><span>コスト</span><span>¥{yen(hd.cost).toLocaleString()} (${hd.cost.toFixed(2)})</span></div>
                          <div className="flex justify-between"><span>入力Token</span><span>{n(hd.inTok)}</span></div>
                          <div className="flex justify-between"><span>出力Token</span><span>{n(hd.outTok)}</span></div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </Card>
            <button onClick={() => setShowTable(v => !v)} className="mt-3 w-full flex items-center gap-2 px-4 py-2 bg-white border border-[#E3E6EB] rounded-lg text-sm text-left">
              {showTable ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}日別の表を表示（{view.daily.length}日）
            </button>
            {showTable && (
              <Card className="mt-2 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="bg-[#F5F6F8] text-[#626B7F] text-left">
                    {['日付', '利用回数', '入力Token', '出力Token', 'コスト(USD)', 'コスト(円)'].map(h => <th key={h} className="px-3 py-2 font-normal">{h}</th>)}
                  </tr></thead>
                  <tbody>{view.daily.map(d => (
                    <tr key={d.day} className="border-t border-[#E3E6EB]">
                      <td className="px-3 py-1.5">{d.day}</td>
                      <td className="px-3 py-1.5 text-right">{n(d.count)}</td>
                      <td className="px-3 py-1.5 text-right">{n(d.inTok)}</td>
                      <td className="px-3 py-1.5 text-right">{n(d.outTok)}</td>
                      <td className="px-3 py-1.5 text-right">{d.cost.toFixed(4)}</td>
                      <td className="px-3 py-1.5 text-right">{yen(d.cost).toLocaleString()}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </Card>
            )}
          </div>

          {/* ユーザー別 */}
          <div>
            <h2 className="text-2xl font-bold mb-2">ユーザー別利用状況</h2>
            <Card className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="bg-[#F5F6F8] text-[#626B7F] text-left">
                  {['メールアドレス', '利用回数', '入力Token', '出力Token', 'コスト（USD）', '最終利用'].map(h => <th key={h} className="px-3 py-2 font-normal">{h}</th>)}
                </tr></thead>
                <tbody>{view.byUser.map(u => (
                  <tr key={u.email} className="border-t border-[#E3E6EB]">
                    <td className="px-3 py-1.5">{u.email}</td>
                    <td className="px-3 py-1.5 text-right">{n(u.count)}</td>
                    <td className="px-3 py-1.5 text-right">{n(u.inTok)}</td>
                    <td className="px-3 py-1.5 text-right">{n(u.outTok)}</td>
                    <td className="px-3 py-1.5 text-right">{u.cost.toFixed(2)}</td>
                    <td className="px-3 py-1.5">{fmtDt(u.lastAt)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </Card>
          </div>

          {/* 履歴 */}
          <div>
            <div className="flex items-end justify-between mb-2">
              <h2 className="text-2xl font-bold">直近の利用履歴 <span className="text-xs font-normal text-[#626B7F]">時刻はUTC</span></h2>
              <button onClick={csv} className="px-4 py-2 bg-white border border-[#E3E6EB] rounded-lg text-sm hover:bg-zinc-50">CSVでダウンロード</button>
            </div>
            <Card className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="bg-[#F5F6F8] text-[#626B7F] text-left">
                  {['日時', 'ユーザー', '機能', '入力Token', '出力Token', 'コスト（USD）'].map(h => <th key={h} className="px-3 py-2 font-normal">{h}</th>)}
                </tr></thead>
                <tbody>{view.hist.slice(0, limit).map(l => (
                  <tr key={l.id} className="border-t border-[#E3E6EB]">
                    <td className="px-3 py-1.5 whitespace-nowrap">{fmtDt(l.created_at)}</td>
                    <td className="px-3 py-1.5">{l.user_email}</td>
                    <td className="px-3 py-1.5">{ACTION_LABELS[l.action] ?? l.action}</td>
                    <td className="px-3 py-1.5 text-right">{n(l.input_tokens)}</td>
                    <td className="px-3 py-1.5 text-right">{n(l.output_tokens)}</td>
                    <td className="px-3 py-1.5 text-right">{l.cost_usd.toFixed(4)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </Card>
            {view.hist.length > limit && (
              <button onClick={() => setLimit(l => l + PAGE)} className="mt-3 px-4 py-2 bg-white border border-[#E3E6EB] rounded-lg text-sm">
                もっと見る（残り{view.hist.length - limit}件）
              </button>
            )}
          </div>
        </>)}

        <p className="text-xs text-[#626B7F]">為替 ¥{USD_JPY}/USD ・ 集計対象は直近5,000件のログ</p>
      </div>
    </main>
  )
}
