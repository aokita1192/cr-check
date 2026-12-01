import type { AiRun, Comment, Review, Snapshot } from './types'

export type ReviewData = {
  review: Review
  first: Snapshot
  latestRefetch: Snapshot | null
  comments: Comment[]
  run: AiRun | null
}

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((data as { error?: string }).error ?? '処理に失敗しました。もう一度お試しください')
  return data as T
}

export const fmtDate = (iso: string) => {
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`
}
