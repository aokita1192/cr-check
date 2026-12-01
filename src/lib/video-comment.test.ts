import { describe, it, expect } from 'vitest'
import { buildEditedContent, parseComment, toggleDoneContent } from './video-comment'

describe('動画コメント（既存形式が壊れていない）', () => {
  it('既存の形式をこれまでどおり読む', () => {
    expect(parseComment('テキスト')).toEqual({ text: 'テキスト', region: null, replyTo: null, done: false })
    expect(parseComment('[C:red]修正してください')).toMatchObject({ text: '修正してください', done: false })
    expect(parseComment('[C:red][R:0.100,0.200,0.300,0.400]ここ')).toMatchObject({ text: 'ここ', region: { x1: 0.1, y1: 0.2, x2: 0.3, y2: 0.4 } })
    expect(parseComment('[REPLY:abc][C:red]返信')).toMatchObject({ text: '返信', replyTo: 'abc', done: false })
  })
  it('修正済みの印は本文に出ない。切替で往復できる', () => {
    const c = '[C:red][R:0.100,0.200,0.300,0.400]ここ'
    const done = toggleDoneContent(c)
    expect(parseComment(done)).toMatchObject({ text: 'ここ', done: true, region: { x1: 0.1 } })
    expect(toggleDoneContent(done)).toBe(c)
  })
  it('編集しても範囲と修正済みを引き継ぐ', () => {
    const e = buildEditedContent('[DONE][C:red][R:0.100,0.200,0.300,0.400]古い', ' 新しい ')
    expect(e).toBe('[DONE][C:red][R:0.100,0.200,0.300,0.400]新しい')
    expect(buildEditedContent('[C:red]古い', '新')).toBe('[C:red]新')
  })
})
