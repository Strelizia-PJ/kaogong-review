-- ============================================================================
-- 复习应用 云端基线 schema（0001_init）
--
-- 用途：为邮箱密码认证 + 云同步建立四张业务表（subjects / knowledge_points /
--       mistake_points / review_logs），含 updated_at 触发器、同步查询索引与
--       行级安全（RLS）。
-- 执行位置：Supabase Dashboard → SQL Editor，整个文件粘贴后执行即可（可重复执行）。
--
-- 模型约定：
--   * 主键 uuid 由客户端生成，云端不做默认值生成。
--   * 软删除模型：删除 = deleted = true 的行更新，云端行永不物理删除，
--     因此不建任何 DELETE 策略。
--   * review_logs 只追加、从不更新，故不设 updated_at 列、不挂触发器，
--     RLS 只开放 SELECT / INSERT。
--   * 跨表外键（subject_id / kp_id）刻意不建：客户端 upsert 按行独立推送，
--     行到达顺序无法保证父行先到，外键会误拒；一致性由客户端保证。
-- ============================================================================

-- ---------- updated_at 触发器函数 ----------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------- subjects（科目） ----------
create table if not exists public.subjects (
  id          uuid primary key,
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name        text not null,
  sort_order  integer not null default 0,
  deleted     boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists subjects_user_id_updated_at_idx
  on public.subjects (user_id, updated_at);

drop trigger if exists subjects_set_updated_at on public.subjects;
create trigger subjects_set_updated_at
  before insert or update on public.subjects
  for each row execute function public.set_updated_at();

alter table public.subjects enable row level security;

drop policy if exists "subjects_select_own" on public.subjects;
create policy "subjects_select_own" on public.subjects
  for select using (auth.uid() = user_id);

drop policy if exists "subjects_insert_own" on public.subjects;
create policy "subjects_insert_own" on public.subjects
  for insert with check (auth.uid() = user_id);

drop policy if exists "subjects_update_own" on public.subjects;
create policy "subjects_update_own" on public.subjects
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ---------- knowledge_points（知识点 / FSRS 卡片） ----------
create table if not exists public.knowledge_points (
  id          uuid primary key,
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  subject_id  uuid not null,
  name        text not null,
  content_md  text not null default '',
  tags        text[] not null default '{}',
  card        jsonb not null,
  due         timestamptz not null default now(),
  deleted     boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists knowledge_points_user_id_updated_at_idx
  on public.knowledge_points (user_id, updated_at);

create index if not exists knowledge_points_user_id_due_idx
  on public.knowledge_points (user_id, due);

drop trigger if exists knowledge_points_set_updated_at on public.knowledge_points;
create trigger knowledge_points_set_updated_at
  before insert or update on public.knowledge_points
  for each row execute function public.set_updated_at();

alter table public.knowledge_points enable row level security;

drop policy if exists "knowledge_points_select_own" on public.knowledge_points;
create policy "knowledge_points_select_own" on public.knowledge_points
  for select using (auth.uid() = user_id);

drop policy if exists "knowledge_points_insert_own" on public.knowledge_points;
create policy "knowledge_points_insert_own" on public.knowledge_points
  for insert with check (auth.uid() = user_id);

drop policy if exists "knowledge_points_update_own" on public.knowledge_points;
create policy "knowledge_points_update_own" on public.knowledge_points
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ---------- mistake_points（易错点） ----------
create table if not exists public.mistake_points (
  id           uuid primary key,
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kp_id        uuid,
  content_md   text not null default '',
  tags         text[] not null default '{}',
  error_count  integer not null default 0,
  deleted      boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists mistake_points_user_id_updated_at_idx
  on public.mistake_points (user_id, updated_at);

drop trigger if exists mistake_points_set_updated_at on public.mistake_points;
create trigger mistake_points_set_updated_at
  before insert or update on public.mistake_points
  for each row execute function public.set_updated_at();

alter table public.mistake_points enable row level security;

drop policy if exists "mistake_points_select_own" on public.mistake_points;
create policy "mistake_points_select_own" on public.mistake_points
  for select using (auth.uid() = user_id);

drop policy if exists "mistake_points_insert_own" on public.mistake_points;
create policy "mistake_points_insert_own" on public.mistake_points
  for insert with check (auth.uid() = user_id);

drop policy if exists "mistake_points_update_own" on public.mistake_points;
create policy "mistake_points_update_own" on public.mistake_points
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ---------- review_logs（复习日志，只追加） ----------
create table if not exists public.review_logs (
  id           uuid primary key,
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kp_id        uuid not null,
  rating       integer not null check (rating between 1 and 4),
  log          jsonb not null,
  reviewed_at  timestamptz not null default now()
  -- 只追加表：无 updated_at 列，不挂触发器
);

create index if not exists review_logs_user_id_reviewed_at_idx
  on public.review_logs (user_id, reviewed_at);

alter table public.review_logs enable row level security;

drop policy if exists "review_logs_select_own" on public.review_logs;
create policy "review_logs_select_own" on public.review_logs
  for select using (auth.uid() = user_id);

drop policy if exists "review_logs_insert_own" on public.review_logs;
create policy "review_logs_insert_own" on public.review_logs
  for insert with check (auth.uid() = user_id);
