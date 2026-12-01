-- 記事チェック用テーブル（新規のみ。既存テーブルは変更しない）。
-- サーバー側から service role で読み書きする。RLS を有効にし、ポリシーは作らない（anon からは触れない）。

create table if not exists article_reviews (
  id uuid primary key,
  url text not null,
  regulation text not null check (regulation in ('moving', 'car')),
  created_by text not null,
  created_at timestamptz not null default now()
);

create table if not exists article_snapshots (
  id uuid primary key,
  review_id uuid not null references article_reviews(id) on delete cascade,
  kind text not null check (kind in ('first', 'refetch')),
  fetched_at timestamptz not null default now(),
  html text not null,
  paragraphs jsonb not null
);
create index if not exists article_snapshots_review_idx on article_snapshots(review_id, fetched_at);
-- 初回（first）のスナップショットはレビューにつき1件だけ。更新しない。
create unique index if not exists article_snapshots_first_uq on article_snapshots(review_id) where kind = 'first';

create table if not exists article_comments (
  id uuid primary key,
  review_id uuid not null references article_reviews(id) on delete cascade,
  source text not null check (source in ('human', 'ai')),
  text text not null,
  quote text not null,
  anchor jsonb not null,            -- { paragraphId, before, after, start }
  status text not null default 'open' check (status in ('open', 'done', 'reopen')),
  manual_done boolean not null default false,
  ai_key text,
  regulation_name text,
  suggestion text,
  fix_reason text,
  created_by text not null,
  created_at timestamptz not null default now()   -- 番号は保存せず、これと入力順から計算する
);
create index if not exists article_comments_review_idx on article_comments(review_id, created_at);

create table if not exists article_ai_runs (
  id uuid primary key,
  review_id uuid not null references article_reviews(id) on delete cascade,
  status text not null check (status in ('running', 'done', 'failed', 'cancelled')),
  progress int not null default 0,
  stage int not null default 0,
  findings jsonb not null default '[]'::jsonb,   -- AiFinding[]
  dropped_count int not null default 0,
  error text,
  created_at timestamptz not null default now()
);
create index if not exists article_ai_runs_review_idx on article_ai_runs(review_id, created_at);

create table if not exists article_fix_checks (
  id uuid primary key default gen_random_uuid(),
  review_id uuid not null references article_reviews(id) on delete cascade,
  comment_id uuid not null references article_comments(id) on delete cascade,
  fixed boolean not null,
  reason text not null,
  created_at timestamptz not null default now()
);

alter table article_reviews enable row level security;
alter table article_snapshots enable row level security;
alter table article_comments enable row level security;
alter table article_ai_runs enable row level security;
alter table article_fix_checks enable row level security;
