import type { RegulationKind } from './types'

// 台本チェック（CRチェック/app.py の SERVICES）と同じ Google スプレッドシートを参照する。
export const REGULATION_SOURCES: Record<RegulationKind, { label: string; sheetId: string; gid: string }> = {
  moving: { label: '引越し', sheetId: '1qUy2FJ9YA1XULzEEzDrQoLMhLpwg0wDd3_WfNHhYzxM', gid: '29362933' },
  car: { label: '車買取', sheetId: '1fEFmeeEVk2jeL3Z3MnZZ82ixaPVSDSXaTP60LDakZjY', gid: '0' },
}

/** 自社サービス。審査基準は自社についての記述にだけ適用し、他社の記述は指摘しない。 */
export const BRANDS: Record<RegulationKind, { names: string[]; url: string }> = {
  moving: { names: ['ハレシー引越し見積もり', 'HALESEE引越し見積もり'], url: 'https://halesee-hikkoshi.jp/' },
  car: { names: ['MOTA車買取'], url: 'https://autoc-one.jp/ullo/' },
}

export class RegulationError extends Error {}

export function regulationCsvUrl(kind: RegulationKind): string {
  const s = REGULATION_SOURCES[kind]
  return `https://docs.google.com/spreadsheets/d/${s.sheetId}/export?format=csv&gid=${s.gid}`
}

/** RFC4180 風の CSV パーサ（引用符内の改行・"" に対応）。 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cell = '', q = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++ } else q = false }
      else cell += ch
    } else if (ch === '"') q = true
    else if (ch === ',') { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(cell); cell = ''; rows.push(row); row = []
    } else cell += ch
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row) }
  return rows
}

const DETAIL_COLS = ['ルール（判定基準）', 'ルール（チェックポイント詳細）', 'チェックポイント詳細']

/** 台本チェックの get_regulations と同じ規則で、シートの CSV をプロンプト用テキストにする。 */
export function csvToRegulationText(csv: string): string {
  const rows = parseCsv(csv)
  const headerIdx = rows.findIndex(r => r.some(c => DETAIL_COLS.some(d => c.includes(d))))
  if (headerIdx < 0) throw new RegulationError('レギュレーションの形式が想定と異なります')
  const header = rows[headerIdx].map(c => c.trim())
  const col = (names: string[]) => header.findIndex(h => names.includes(h))
  const iDetail = col(DETAIL_COLS)
  const iNo = col(['No', 'No.'])
  const iCat = col(['分類', 'カテゴリ'])
  const iItem = col(['項目', 'チェック項目'])
  const iOk = col(['OK例'])
  const iNg = col(['NG例'])
  const iNote = col(['注釈（コピペして使用）', '補足事項', '法的リスク'])
  const get = (r: string[], i: number) => (i >= 0 ? (r[i] ?? '').trim() : '')
  const blocks: string[] = []
  for (const r of rows.slice(headerIdx + 1)) {
    const detail = get(r, iDetail)
    if (!detail) continue
    let b = `【No.${get(r, iNo)}】${get(r, iCat)}／${get(r, iItem)}\nチェックポイント：${detail}\n`
    if (get(r, iOk)) b += `OK例：${get(r, iOk)}\n`
    if (get(r, iNg)) b += `修正対象例：${get(r, iNg)}\n`
    if (get(r, iNote)) b += `補足：${get(r, iNote)}\n`
    blocks.push(b)
  }
  if (!blocks.length) throw new RegulationError('レギュレーションが空です')
  return blocks.join('\n---\n')
}

const TTL = 60 * 60 * 1000
const cache = new Map<RegulationKind, { text: string; exp: number }>()

export async function getRegulations(kind: RegulationKind, fetchImpl: typeof fetch = fetch): Promise<string> {
  const hit = cache.get(kind)
  if (hit && hit.exp > Date.now()) return hit.text
  let res: Response
  try { res = await fetchImpl(regulationCsvUrl(kind), { cache: 'no-store' }) }
  catch { throw new RegulationError('レギュレーションを取得できませんでした') }
  if (!res.ok) throw new RegulationError('レギュレーションを取得できませんでした')
  const text = csvToRegulationText(await res.text())
  cache.set(kind, { text, exp: Date.now() + TTL })
  return text
}
