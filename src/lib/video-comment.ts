export type Region = { x1: number; y1: number; x2: number; y2: number }

// コメント内容をパース: [REPLY:uuid][C:xxx][R:x1,y1,x2,y2]テキスト
export function parseComment(content: string): { text: string; region: Region | null; replyTo: string | null; done: boolean } {
  let rest = content
  // 修正済みは先頭の [DONE] で表す（既存の [REPLY:]/[C:]/[R:] と同じ、content に印を付ける方式。DBの変更なし）
  const done = rest.startsWith('[DONE]')
  if (done) rest = rest.slice('[DONE]'.length)
  let replyTo: string | null = null
  const rm2 = rest.match(/^\[REPLY:([^\]]+)\]/)
  if (rm2) { replyTo = rm2[1]; rest = rest.slice(rm2[0].length) }
  const cm = rest.match(/^\[C:\w+\]/)
  if (cm) rest = rest.slice(cm[0].length)
  let region: Region | null = null
  const rm = rest.match(/^\[R:([\d.,]+)\]/)
  if (rm) {
    const parts = rm[1].split(',').map(Number)
    region = { x1: parts[0], y1: parts[1], x2: parts[2], y2: parts[3] }
    rest = rest.slice(rm[0].length)
  }
  return { text: rest, region, replyTo, done }
}

/** 修正済みの切替。先頭の [DONE] の付け外しだけを行い、ほかの印（[REPLY:][C:][R:]）とテキストは変えない。 */
export function toggleDoneContent(content: string): string {
  return content.startsWith('[DONE]') ? content.slice('[DONE]'.length) : `[DONE]${content}`
}

/** 編集後の content を組み立てる。修正済みの状態は引き継ぐ。 */
export function buildEditedContent(original: string, newText: string): string {
  const { region, done } = parseComment(original)
  const regionPart = region ? `[R:${region.x1.toFixed(3)},${region.y1.toFixed(3)},${region.x2.toFixed(3)},${region.y2.toFixed(3)}]` : ''
  return `${done ? '[DONE]' : ''}[C:red]${regionPart}${newText.trim()}`
}
