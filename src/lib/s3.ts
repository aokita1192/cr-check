import { AwsClient } from 'aws4fetch'

// R2（S3互換）への署名付きリクエスト。AWS SDK は Cloudflare Workers で設定ファイルを探しに行って失敗するため、軽量な aws4fetch を使う。
// 環境変数はリクエスト処理中にしか読めないので、初回利用時にクライアントを作る。
let _client: AwsClient | undefined
function client(): AwsClient {
  return (_client ??= new AwsClient({
    accessKeyId: process.env.R2_ACCESS_KEY_ID!,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
    service: 's3',
    region: 'auto',
  }))
}
const bucketName = () => process.env.R2_BUCKET_NAME!
const objectUrl = (key: string) =>
  `${process.env.R2_ENDPOINT!.replace(/\/+$/, '')}/${bucketName()}/${key.split('/').map(encodeURIComponent).join('/')}`

/** オブジェクトを PUT する。失敗時は例外 */
export async function putR2Raw(key: string, body: BodyInit, contentType: string): Promise<void> {
  const res = await client().fetch(objectUrl(key), { method: 'PUT', body, headers: { 'Content-Type': contentType } })
  if (!res.ok) throw new Error(`R2 PUT failed: ${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`)
}

/** オブジェクトを GET する（Range 対応）。返り値は生の Response（存在しない場合は status 404） */
export function getR2Response(key: string, range?: string | null): Promise<Response> {
  return client().fetch(objectUrl(key), { method: 'GET', headers: range ? { Range: range } : {} })
}

export async function uploadVideoToR2(
  file: File,
  projectId: string
): Promise<string> {
  const extension = file.name.split('.').pop()
  const key = `videos/${projectId}.${extension}`

  const arrayBuffer = await file.arrayBuffer()
  const buffer = Buffer.from(arrayBuffer)

  await putR2Raw(key, buffer, file.type)

  // R2のパブリックURLを返す (カスタムドメインまたはエンドポイントから構築)
  const endpoint = process.env.R2_ENDPOINT!
  return `${endpoint}/${bucketName()}/${key}`
}

export async function putR2Object(key: string, body: Buffer | string, contentType: string): Promise<void> {
  await putR2Raw(key, typeof body === 'string' ? body : new Uint8Array(body), contentType)
}

/** 存在しなければ null */
export async function getR2Object(key: string): Promise<Buffer | null> {
  const res = await getR2Response(key)
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`R2 GET failed: ${res.status}`)
  return Buffer.from(await res.arrayBuffer())
}
