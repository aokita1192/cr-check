import { defineConfig } from '@playwright/test'

// 画面の検証用。ARTICLE_MOCK=1（固定データ・モックAI・メモリ保存）で起動する。本番ビルドではモックは無効。
export default defineConfig({
  testDir: './e2e',
  timeout: 360_000,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: 'http://localhost:3100', viewport: { width: 1440, height: 900 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' },
  webServer: {
    command: 'ARTICLE_MOCK=1 ARTICLE_MOCK_DELAY_MS=26000 npx next dev -p 3100',
    url: 'http://localhost:3100/login',
    reuseExistingServer: false,
    timeout: 120_000,
  },
})
