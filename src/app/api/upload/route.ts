import { NextRequest, NextResponse } from 'next/server'
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3'
import { supabase } from '@/lib/supabase'


const r2 = new S3Client({
  region: 'auto',
  endpoint: process.env.R2_ENDPOINT!,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID!,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
  },
})

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData()

    // Support both 'video' and 'image' field names
    const file = (formData.get('video') ?? formData.get('image')) as File | null
    const mediaType = (formData.get('media_type') as string | null) ?? 'video'

    if (!file) {
      return NextResponse.json({ error: 'ファイルが見つかりません' }, { status: 400 })
    }

    const isImage = mediaType === 'image'
    const allowedImageTypes = ['image/png', 'image/jpeg', 'image/webp']
    if (isImage && !allowedImageTypes.includes(file.type)) {
      return NextResponse.json({ error: 'PNG, JPG, WebP のみ対応しています' }, { status: 400 })
    }

    const projectId = crypto.randomUUID()
    const ext = file.name.split('.').pop() ?? (isImage ? 'png' : 'mp4')
    const folder = isImage ? 'images' : 'videos'
    const key = `${folder}/${projectId}.${ext}`

    const buffer = new Uint8Array(await file.arrayBuffer())

    await r2.send(
      new PutObjectCommand({
        Bucket: process.env.R2_BUCKET_NAME!,
        Key: key,
        Body: buffer,
        ContentType: file.type,
      })
    )

    const publicBase = process.env.R2_PUBLIC_URL ?? `${process.env.R2_ENDPOINT}/${process.env.R2_BUCKET_NAME}`
    const fileUrl = `${publicBase}/${key}`

    const { error: dbError } = await supabase
      .from('projects')
      .insert({ id: projectId, video_url: fileUrl, media_type: mediaType })

    if (dbError) throw dbError

    return NextResponse.json({ projectId })
  } catch (err) {
    console.error('Upload error:', err)
    return NextResponse.json({ error: 'アップロードに失敗しました' }, { status: 500 })
  }
}
