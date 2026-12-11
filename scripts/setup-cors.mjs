import { S3Client, PutBucketCorsCommand } from '@aws-sdk/client-s3'

// 使い方: R2_ENDPOINT=... R2_ACCESS_KEY_ID=... R2_SECRET_ACCESS_KEY=... R2_BUCKET_NAME=... node scripts/setup-cors.mjs
function requireEnv(name) {
  const v = process.env[name]
  if (!v) { console.error(`環境変数 ${name} が未設定です`); process.exit(1) }
  return v
}

const r2 = new S3Client({
  region: 'auto',
  endpoint: requireEnv('R2_ENDPOINT'),
  credentials: {
    accessKeyId: requireEnv('R2_ACCESS_KEY_ID'),
    secretAccessKey: requireEnv('R2_SECRET_ACCESS_KEY'),
  },
})

await r2.send(new PutBucketCorsCommand({
  Bucket: requireEnv('R2_BUCKET_NAME'),
  CORSConfiguration: {
    CORSRules: [
      {
        AllowedOrigins: ['*'],
        AllowedMethods: ['GET', 'HEAD', 'PUT', 'POST'],
        AllowedHeaders: ['*'],
        MaxAgeSeconds: 3600,
      },
    ],
  },
}))

console.log('CORS configured successfully!')
