-- 記事チェックのレビューを作成から30日で自動削除する（子テーブルは on delete cascade で連動）。
-- R2 の articles/ プレフィックスにも同じ30日のライフサイクルルールを設定済み。
-- 事前に Database → Extensions で pg_cron を有効にしておくこと。
create extension if not exists pg_cron;

select cron.schedule(
  'article-reviews-expire',
  '0 3 * * *',
  $$delete from article_reviews where created_at < now() - interval '30 days'$$
);
