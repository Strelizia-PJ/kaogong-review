-- ============================================================================
-- 复习应用 云端 schema v4（0004_study）
--
-- 用途：新表 study_records（每日学习时长，一行/(user, day)）。
-- 执行位置：Supabase Dashboard → SQL Editor，整个文件粘贴后执行即可（可重复执行）。
-- 依赖 0002_v2.sql 创建的 set_updated_at 触发器函数；与 0003_exam.sql 无依赖关系，
-- 但按编号顺序执行即可。本文件幂等（create table / index / policy if not exists 或先 drop）。
--
-- 模型约定与 0002 相同：
--   * 主键 uuid 由客户端生成，云端不做默认值生成。
--   * 软删除模型：deleted 列仅为与六表模式统一保留，客户端不提供删除入口，
--     云端行永不物理删除，因此不建任何 DELETE 策略。
--   * 业务约定：同一天重录 = 客户端复用原行 id 只更新 minutes，
--     云端 upsert onConflict:'id' 命中同 id，按 updated_at LWW 自然覆盖。
-- ============================================================================
create table if not exists public.study_records (
  id         uuid primary key,
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  day_key    date not null,
  minutes    integer not null check (minutes between 1 and 1440),
  deleted    boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists study_records_user_id_updated_at_idx
  on public.study_records (user_id, updated_at);

drop trigger if exists study_records_set_updated_at on public.study_records;
create trigger study_records_set_updated_at
  before insert or update on public.study_records
  for each row execute function public.set_updated_at();

alter table public.study_records enable row level security;

drop policy if exists "study_records_select_own" on public.study_records;
create policy "study_records_select_own" on public.study_records
  for select using (auth.uid() = user_id);

drop policy if exists "study_records_insert_own" on public.study_records;
create policy "study_records_insert_own" on public.study_records
  for insert with check (auth.uid() = user_id);

drop policy if exists "study_records_update_own" on public.study_records;
create policy "study_records_update_own" on public.study_records
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
