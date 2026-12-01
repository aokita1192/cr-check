import type { Comment } from './types'

/** 番号は保存せず、作成順（削除済みを除く）から毎回計算する。1始まり。 */
export function numberComments<T extends Pick<Comment, 'id' | 'createdAt'>>(comments: T[]): Map<string, number> {
  const sorted = comments
    .map((c, i) => ({ c, i }))
    .sort((a, b) => (a.c.createdAt < b.c.createdAt ? -1 : a.c.createdAt > b.c.createdAt ? 1 : a.i - b.i))
  const map = new Map<string, number>()
  sorted.forEach(({ c }, n) => map.set(c.id, n + 1))
  return map
}
