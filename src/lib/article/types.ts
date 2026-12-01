// 記事チェックのデータモデル（md 5-1）。名称は既存コードに合わせて英語名を使う。

export type RegulationKind = 'moving' | 'car'
export type SnapshotKind = 'first' | 'refetch'
export type CommentSource = 'human' | 'ai'
export type CommentStatus = 'open' | 'done' | 'reopen'

export type Paragraph = { id: string; text: string }

export type Review = {
  id: string
  url: string
  regulation: RegulationKind
  createdBy: string
  createdAt: string
}

export type Snapshot = {
  id: string
  reviewId: string
  kind: SnapshotKind
  fetchedAt: string
  /** 無害化済みHTML。各ブロックに data-pid を付ける */
  html: string
  paragraphs: Paragraph[]
}

export type Anchor = {
  paragraphId: string
  before: string
  after: string
  /** 段落テキスト内の開始位置（ヒント。文脈で検証する） */
  start: number
  /** 複数の段落にまたがる指摘のとき（先頭から順）。1段落だけなら無し */
  segments?: { paragraphId: string; start: number; end: number; text: string }[]
  /** 四角形で囲んだ指摘。記事上の位置は、基準の段落からの相対で持つ */
  region?: Region
}

/** x・w は記事の表示幅に対する比率、dy・h は基準の段落の上端からのピクセル（dy は負もありうる） */
export type Region = { paragraphId: string; x: number; w: number; dy: number; h: number; /** スクショ上の四角形。x・w は幅比、dy・h はスクショ上端からのピクセル（撮影幅基準） */ shot?: true }

export type Comment = {
  id: string
  reviewId: string
  source: CommentSource
  text: string
  quote: string
  anchor: Anchor
  status: CommentStatus
  createdBy: string
  createdAt: string
  // AI のみ
  aiKey?: string
  regulationName?: string
  suggestion?: string
  /** 手動で修正済みにしたか（AI確認で上書きしないため） */
  manualDone?: boolean
  /** 直近のAI確認の理由 */
  fixReason?: string
}

export type AiRunStatus = 'running' | 'done' | 'failed' | 'cancelled'

export type AiFinding = {
  key: string
  quote: string
  paragraphId: string
  reason: string
  regulationName: string
  suggestion: string
  decision: 'adopt' | 'reject'
  editedText: string
  addedCommentId: string | null
}

export type AiRun = {
  id: string
  reviewId: string
  status: AiRunStatus
  progress: number
  stage: number
  findings: AiFinding[]
  /** 検証で捨てた件数 */
  droppedCount: number
  error?: string
  createdAt: string
}

export type FixCheck = {
  commentId: string
  fixed: boolean
  reason: string
}

export type Locate = { paragraphId: string; start: number; end: number }
