import type { Comment, CommentStatus, FixCheck } from './types'

/** 手動切替：open ⇄ done。reopen から押した場合は done にする。 */
export function toggleManual(c: Comment): Comment {
  if (c.status === 'done') return { ...c, status: 'open', manualDone: false }
  return { ...c, status: 'done', manualDone: true }
}

/** AI確認の結果を反映。手動で done にしたものは上書きしない。open のものだけ done / reopen へ。 */
export function applyFixCheck(c: Comment, r: FixCheck): Comment {
  if (c.status === 'done' && c.manualDone) return c
  if (c.status === 'done') return c
  const status: CommentStatus = r.fixed ? 'done' : 'reopen'
  return { ...c, status, fixReason: r.reason }
}
