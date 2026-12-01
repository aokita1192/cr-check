import { S3Client, PutBucketCorsCommand } from '@aws-sdk/client-s3'

const r2 = new S3Client({
  region: 'auto',
  endpoint: 'https://7370d82311a26f7d8ef15cde583c3e0b.r2.cloudflarestorage.com',
  credentials: {
    accessKeyId: '5178cdd5b3e0e0d801ea6af01efdc2d4',
    secretAccessKey: 'e0a0f36c8849b1afac30ee960fecc5751193ff973aa493a15b744f808f4a97fb',
  },
})

await r2.send(new PutBucketCorsCommand({
  Bucket: 'video-review-storage',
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
